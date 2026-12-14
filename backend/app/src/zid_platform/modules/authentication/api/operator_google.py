"""Sign in to the Operator Console with Google.

    GET /authn/operator/google/status                          {"enabled": bool}: whether the sign-in page shows the Google button
    GET /authn/operator/google/start?client_id=&return_to=     redirect to Google (authorization code + PKCE + nonce)
    GET /authn/operator/google/callback?code=&state=           Google redirects back here -> identity session + cookie, then the sign-in page

Who may sign in: only an operator that already exists. The email Google has VERIFIED must be the sign-in email of an operator of the
operator tenant (the configured login or the one the operator set on their profile). Nobody is created, linked or invited here, so a
stranger with a Google account gets nothing. The session is recorded at AAL-Z2 with the context `operator:google`, which the operator
gate and the step-up check accept the same way they accept `operator:password`.

Configuration (all three optional; without a client id and secret the button is hidden and both routes answer 404):
    ZID_OPERATOR_GOOGLE_CLIENT_ID, ZID_OPERATOR_GOOGLE_CLIENT_SECRET   the Google OAuth web client
    ZID_OPERATOR_GOOGLE_REDIRECT_URI    default <operator origin>/operator/authn/operator/google/callback (127.0.0.1 shown to Google as localhost)

The request is bound to the browser that started it by a short-lived signed cookie (keyed from the client secret, so every cell node
agrees); the state in the URL must match it, so a callback link someone else built is refused. Google's token endpoint and keys are
fetched through the same outbound-request guard as every other server-side fetch.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlencode, urlparse

import httpx
from fastapi import APIRouter, Query, Request, Response
from fastapi.responses import RedirectResponse
from zid_app.resilience import budget_timeout
from zid_context import RequestContext, current_context
from zid_crypto import CryptoError, verify_external_jws
from zid_db import tenant_transaction
from zid_errors import ZidError
from zid_outbox import emit

from zid_platform import egress
from zid_platform.api_auth import request_engine
from zid_platform.modules.authentication.api.webauthn import _set_cookie, _settings
from zid_platform.modules.authentication.application import operator_login
from zid_platform.modules.configuration.ports import session_expiry
from zid_platform.modules.principal.ports import PrincipalStatus, load_principal
from zid_platform.modules.session.ports import (
    Session,
    SessionStatus,
    client_tenant,
    create_session,
    issue_handle,
)

router = APIRouter(tags=["authentication"], include_in_schema=False)

GOOGLE_CONTEXT = "operator:google"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
ISSUERS = ("https://accounts.google.com", "accounts.google.com")
STATE_COOKIE = "__Host-zid_operator_google"
STATE_TTL = 600
JWKS_TTL = 3600
SIGN_IN = "/operator/sign-in"


@dataclass(frozen=True, slots=True)
class GoogleSettings:
    client_id: str
    client_secret: str
    redirect_uri: str


def google_settings(
    client_id: str | None, client_secret: str | None, redirect_uri: str | None, origin: str | None
) -> GoogleSettings | None:
    """None unless both the client id and the secret are set."""
    if not client_id or not client_secret:
        return None
    uri = redirect_uri
    if not uri:
        if not origin:
            raise RuntimeError(
                "ZID_OPERATOR_GOOGLE_CLIENT_ID needs ZID_OPERATOR_ORIGIN (or ZID_OPERATOR_GOOGLE_REDIRECT_URI)"
            )
        # Google accepts http only for localhost, never for an IP address.
        base = origin.rstrip("/").replace("//127.0.0.1", "//localhost", 1)
        uri = f"{base}/operator/authn/operator/google/callback"
    parsed = urlparse(uri)
    if parsed.scheme != "https" and not (
        parsed.scheme == "http" and parsed.hostname == "localhost"
    ):
        raise RuntimeError("the Google redirect URI must be https (or http://localhost)")
    return GoogleSettings(client_id, client_secret, uri)


def _config(request: Request) -> GoogleSettings:
    found: GoogleSettings | None = getattr(request.app.state, "operator_google", None)
    if found is None:
        raise ZidError("NOT_FOUND", "Not found.", http_status=404)
    return found


def _ctx() -> RequestContext:
    return current_context() or RequestContext("req_unknown", "cor_unknown", "zoiko-id", "unknown")


# ----------------------------------------------------------------------------- the browser-bound state cookie


def _key(cfg: GoogleSettings) -> bytes:
    return hashlib.sha256(b"zid-operator-google|" + cfg.client_secret.encode()).digest()


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def seal(cfg: GoogleSettings, payload: dict[str, Any]) -> str:
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    return f"{body}.{_b64(hmac.new(_key(cfg), body.encode(), hashlib.sha256).digest())}"


def unseal(cfg: GoogleSettings, value: str | None, now: float) -> dict[str, Any] | None:
    """The payload, or None when the cookie is missing, altered or older than ten minutes."""
    try:
        body, mac = (value or "").split(".")
        want = _b64(hmac.new(_key(cfg), body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(mac, want):
            return None
        payload: dict[str, Any] = json.loads(_unb64(body))
    except (ValueError, TypeError):
        return None
    return payload if isinstance(payload, dict) and float(payload.get("e", 0)) > now else None


def safe_return(value: str | None) -> str:
    """A path inside the console only: never an address someone else could point the browser at."""
    v = value or "/"
    ok = v.startswith("/") and not v.startswith("//") and "\\" not in v and len(v) <= 512
    return v if ok else "/"


# ----------------------------------------------------------------------------- Google's token and keys


async def _post_form(url: str, form: dict[str, str]) -> dict[str, Any]:
    await egress.guard(url, resolve=True)
    async with httpx.AsyncClient(timeout=budget_timeout(8.0), follow_redirects=False) as client:
        response = await client.post(url, data=form, headers={"Accept": "application/json"})
    if response.status_code != 200 or len(response.content) > 64 * 1024:
        raise ZidError("GOOGLE_TOKEN_REFUSED", "Google refused the sign-in.", http_status=502)
    body: dict[str, Any] = response.json()
    return body


async def _keys(request: Request, *, force: bool = False) -> list[dict[str, Any]]:
    state = request.app.state
    cached: tuple[float, list[dict[str, Any]]] | None = getattr(state, "operator_google_jwks", None)
    if cached and not force and time.monotonic() - cached[0] < JWKS_TTL:
        return cached[1]
    await egress.guard(JWKS_URL, resolve=True)
    async with httpx.AsyncClient(timeout=budget_timeout(8.0), follow_redirects=False) as client:
        response = await client.get(JWKS_URL, headers={"Accept": "application/json"})
    if response.status_code != 200 or len(response.content) > 64 * 1024:
        raise ZidError("GOOGLE_KEYS_UNAVAILABLE", "Google sign-in is unavailable.", http_status=502)
    keys = [k for k in response.json().get("keys", []) if isinstance(k, dict)]
    state.operator_google_jwks = (time.monotonic(), keys)
    return keys


def check_claims(claims: dict[str, Any], cfg: GoogleSettings, nonce: str, now: float) -> str:
    """The verified email in the id token, lower-cased. Raises when anything about the token is not right."""
    aud = claims.get("aud")
    audiences = aud if isinstance(aud, list) else [aud]
    if claims.get("iss") not in ISSUERS or cfg.client_id not in audiences:
        raise ZidError("GOOGLE_TOKEN_INVALID", "Google sign-in failed.", http_status=401)
    exp = claims.get("exp")
    if not isinstance(exp, int | float) or exp <= now:
        raise ZidError("GOOGLE_TOKEN_INVALID", "Google sign-in failed.", http_status=401)
    if not isinstance(claims.get("nonce"), str) or not hmac.compare_digest(claims["nonce"], nonce):
        raise ZidError("GOOGLE_TOKEN_INVALID", "Google sign-in failed.", http_status=401)
    email = claims.get("email")
    if not isinstance(email, str) or claims.get("email_verified") not in (True, "true"):
        raise ZidError(
            "GOOGLE_EMAIL_UNVERIFIED", "Google has not verified this email.", http_status=401
        )
    return email.strip().lower()


# ----------------------------------------------------------------------------- routes


@router.get("/authn/operator/google/status")
async def status(request: Request) -> dict[str, bool]:
    return {"enabled": getattr(request.app.state, "operator_google", None) is not None}


@router.get("/authn/operator/google/start")
async def start(
    request: Request,
    client_id: str = Query(min_length=1, max_length=128),
    return_to: str | None = Query(default=None, max_length=512),
) -> Response:
    cfg = _config(request)
    operator = getattr(request.app.state, "operator_settings", None)
    if operator is None or not operator.tenant_id or client_id not in operator.client_ids:
        raise ZidError(
            "OPERATOR_CLIENT_REQUIRED", "Sign in through the Operator Console.", http_status=400
        )
    tenant = await client_tenant(request_engine(request), client_id)
    if tenant is None or tenant != operator.tenant_id:
        raise ZidError("CLIENT_UNKNOWN", "Unknown client.", http_status=400)
    state, nonce, verifier = (
        secrets.token_urlsafe(24),
        secrets.token_urlsafe(24),
        secrets.token_urlsafe(48),
    )
    challenge = _b64(hashlib.sha256(verifier.encode()).digest())
    url = (
        AUTH_URL
        + "?"
        + urlencode(
            {
                "client_id": cfg.client_id,
                "redirect_uri": cfg.redirect_uri,
                "response_type": "code",
                "scope": "openid email",
                "state": state,
                "nonce": nonce,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "prompt": "select_account",
            }
        )
    )
    sealed = seal(
        cfg,
        {
            "s": state,
            "n": nonce,
            "v": verifier,
            "r": safe_return(return_to),
            "c": client_id,
            "e": time.time() + STATE_TTL,
        },
    )
    out = RedirectResponse(url, status_code=303, headers={"Cache-Control": "no-store"})
    out.set_cookie(
        STATE_COOKIE,
        sealed,
        max_age=STATE_TTL,
        path="/",
        secure=True,
        httponly=True,
        samesite="lax",
    )
    return out


def _back(reason: str | None, return_to: str = "/") -> Response:
    query = {"google": "ok" if reason is None else "failed", "returnTo": return_to}
    if reason:
        query["why"] = reason
    out = RedirectResponse(
        f"{SIGN_IN}?{urlencode(query)}", status_code=303, headers={"Cache-Control": "no-store"}
    )
    out.delete_cookie(STATE_COOKIE, path="/", secure=True, httponly=True, samesite="lax")
    return out


async def _record_failure(request: Request, tenant: str, reason: str) -> None:
    """authentication.failed with a privacy-safe reason only: no email, no principal."""
    async with tenant_transaction(request_engine(request), _ctx().with_identity(tenant, None)) as c:
        await emit(
            c,
            name="authentication.failed",
            tenant_id=tenant,
            aggregate_type="authentication_attempt",
            aggregate_id=str(uuid.uuid4()),
            aggregate_version=1,
            data={
                "reason": reason,
                "ceremony": "operator-google",
                "at": datetime.now(UTC).isoformat(),
            },
        )


@router.get("/authn/operator/google/callback")
async def callback(request: Request) -> Response:
    cfg = _config(request)
    operator = getattr(request.app.state, "operator_settings", None)
    if operator is None or not operator.tenant_id:
        return _back("unavailable")
    tenant = operator.tenant_id
    bound = unseal(cfg, request.cookies.get(STATE_COOKIE), time.time())
    params = request.query_params
    if bound is None:
        return _back("expired")
    return_to = safe_return(bound.get("r"))
    if "error" in params:
        return _back("denied", return_to)
    code, state = params.get("code"), params.get("state") or ""
    if not code or not hmac.compare_digest(state, str(bound.get("s", ""))):
        return _back("expired", return_to)
    try:
        tokens = await _post_form(
            TOKEN_URL,
            {
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": cfg.redirect_uri,
                "client_id": cfg.client_id,
                "client_secret": cfg.client_secret,
                "code_verifier": str(bound.get("v", "")),
            },
        )
        id_token = tokens.get("id_token")
        if not isinstance(id_token, str):
            raise ZidError("GOOGLE_TOKEN_INVALID", "Google sign-in failed.", http_status=401)
        try:
            _, claims = verify_external_jws(
                id_token, keys=await _keys(request), algorithms=("RS256",)
            )
        except CryptoError:
            _, claims = verify_external_jws(
                id_token, keys=await _keys(request, force=True), algorithms=("RS256",)
            )  # Google rotated its keys since we cached them
        email = check_claims(claims, cfg, str(bound.get("n", "")), time.time())
    except (ZidError, CryptoError, httpx.HTTPError, egress.EgressError, ValueError):
        await _record_failure(request, tenant, "OPERATOR_GOOGLE_TOKEN_INVALID")
        return _back("failed", return_to)

    logins: dict[str, dict[str, str]] = getattr(request.app.state, "operator_password_logins", {})
    settings = _settings(request)
    now = datetime.now(UTC)
    async with tenant_transaction(request_engine(request), _ctx().with_identity(tenant, None)) as c:
        credential = await operator_login.by_email(c, tenant, email, logins)
        principal = None
        if credential is not None:
            try:
                principal, _ = await load_principal(c, credential.principal_id)
            except Exception:  # noqa: BLE001 - an unknown principal is the same answer as no operator
                principal = None
        if (
            credential is None
            or principal is None
            or principal.status is not PrincipalStatus.ACTIVE
        ):
            refused = True
        else:
            refused = False
            session = Session(
                session_id=str(uuid.uuid4()),
                tenant_id=tenant,
                principal_id=credential.principal_id,
                auth_time=now,
                authentication_context=GOOGLE_CONTEXT,
                aal=2,
                observed_security_revision=principal.security_revision,
                risk_class=1,
                status=SessionStatus.ACTIVE,
                expires_at=await session_expiry(c, now, settings.session_policy.absolute_ttl),
                last_seen_at=now,
            )
            await create_session(c, session)
            handle = await issue_handle(c, session.session_id)
            await emit(
                c,
                name="authentication.succeeded",
                tenant_id=tenant,
                aggregate_type="authentication",
                aggregate_id=session.session_id,
                aggregate_version=1,
                data={
                    "principal_id": credential.principal_id,
                    "session_id": session.session_id,
                    "method": "operator-google",
                    "aal": session.aal,
                },
            )
    if refused:
        await _record_failure(request, tenant, "OPERATOR_GOOGLE_NOT_AN_OPERATOR")
        return _back("not_operator", return_to)
    out = _back(None, return_to)
    _set_cookie(out, handle, session, request, str(bound.get("c") or ""))
    return out
