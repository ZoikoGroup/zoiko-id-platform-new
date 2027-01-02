from __future__ import annotations

import base64
import hashlib
import json
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Mapping

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature, encode_dss_signature


class ZoikoSignInError(Exception):
    """Anything that stops a sign-in. `code` is stable; show your own wording, never `str(error)`, to a person."""

    def __init__(self, code: str, message: str | None = None) -> None:
        super().__init__(message or code)
        self.code = code


@dataclass(frozen=True)
class SignInSession:
    """Keep this on your server (for example in the person's session) until they come back."""

    state: str
    nonce: str
    verifier: str
    redirect_uri: str


def _b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64u(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _slash(s: str) -> str:
    return s.rstrip("/")


Http = Callable[[str, str, Mapping[str, str] | None, bytes | None], tuple[int, bytes]]


def _urllib_http(method: str, url: str, headers: Mapping[str, str] | None, body: bytes | None) -> tuple[int, bytes]:
    req = urllib.request.Request(url, data=body, method=method, headers=dict(headers or {}))
    try:
        with urllib.request.urlopen(req, timeout=15) as r:  # noqa: S310 (addresses come from the connection file and discovery)
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


class ZoikoSignIn:
    def __init__(self, config: Mapping[str, Any], private_key_pem: str | bytes | None = None, http: Http = _urllib_http) -> None:
        for key in ("issuer", "client_id"):
            if not config.get(key):
                raise ZoikoSignInError("bad_config", f"connection file has no {key}")
        self.config = dict(config)
        self._http = http
        self._meta: dict[str, Any] | None = None
        self._key = None
        if config.get("token_endpoint_auth_method") == "private_key_jwt":
            if not private_key_pem:
                raise ZoikoSignInError("bad_config", "this app signs with a private key: pass private_key_pem or private_key_file")
            pem = private_key_pem.encode() if isinstance(private_key_pem, str) else private_key_pem
            self._key = serialization.load_pem_private_key(pem, password=None)

    @classmethod
    def from_files(cls, config_file: str | Path, private_key_file: str | Path | None = None, http: Http = _urllib_http) -> ZoikoSignIn:
        config = json.loads(Path(config_file).read_text("utf-8"))
        if not private_key_file and config.get("private_key_file"):
            # the connection file names its key file: look for it next to the connection file
            private_key_file = Path(config_file).resolve().parent / config["private_key_file"]
        pem = Path(private_key_file).read_bytes() if private_key_file else None
        return cls(config, pem, http)

    def _get_json(self, url: str, headers: Mapping[str, str] | None = None) -> tuple[int, dict[str, Any]]:
        status, raw = self._http("GET", url, headers, None)
        try:
            return status, json.loads(raw or b"{}")
        except ValueError:
            return status, {}

    def discovery(self) -> dict[str, Any]:
        if self._meta is None:
            status, meta = self._get_json(f"{_slash(self.config['issuer'])}/.well-known/openid-configuration")
            if status != 200:
                raise ZoikoSignInError("discovery_failed", f"discovery answered {status}")
            if _slash(str(meta.get("issuer", ""))) != _slash(self.config["issuer"]):
                raise ZoikoSignInError("issuer_mismatch", "discovery names a different issuer")
            self._meta = meta
        return self._meta

    def start_sign_in(self, scope: str = "openid", redirect_uri: str | None = None) -> tuple[str, SignInSession]:
        """Step 1. Returns the address to send the person to, and the session to keep until they return."""
        meta = self.discovery()
        redirect = redirect_uri or (self.config.get("redirect_uris") or [None])[0]
        if not redirect:
            raise ZoikoSignInError("bad_config", "no return address")
        registered = self.config.get("redirect_uris")
        if registered and redirect not in registered:
            raise ZoikoSignInError("bad_config", "return address is not registered")
        verifier = _b64u(secrets.token_bytes(32))
        session = SignInSession(_b64u(secrets.token_bytes(16)), _b64u(secrets.token_bytes(16)), verifier, redirect)
        query = urllib.parse.urlencode(
            {
                "response_type": "code",
                "client_id": self.config["client_id"],
                "redirect_uri": redirect,
                "scope": scope,
                "state": session.state,
                "nonce": session.nonce,
                "code_challenge": _b64u(hashlib.sha256(verifier.encode()).digest()),
                "code_challenge_method": "S256",
            }
        )
        return f"{meta['authorization_endpoint']}?{query}", session

    def finish_sign_in(self, callback: str, session: SignInSession) -> dict[str, Any]:
        """Step 2. `callback` is the full address (or the query string) the person came back to.
        Returns {"claims", "userinfo", "tokens"}."""
        meta = self.discovery()
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(callback).query or callback.lstrip("?")))
        if q.get("error"):
            raise ZoikoSignInError(q["error"], "Zoiko iD did not finish the sign-in")
        if not session or not secrets.compare_digest(q.get("state", ""), session.state):
            raise ZoikoSignInError("state_mismatch", "unknown or reused sign-in")
        if q.get("iss") and _slash(q["iss"]) != _slash(meta["issuer"]):
            raise ZoikoSignInError("issuer_mismatch", "answer came from a different issuer")
        if not q.get("code"):
            raise ZoikoSignInError("no_code", "no code in the answer")

        form = {
            "grant_type": "authorization_code",
            "code": q["code"],
            "redirect_uri": session.redirect_uri,
            "client_id": self.config["client_id"],
            "code_verifier": session.verifier,
        }
        if self._key is not None:
            form["client_assertion_type"] = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer"
            form["client_assertion"] = self._assertion(meta)
        status, raw = self._http(
            "POST", meta["token_endpoint"], {"content-type": "application/x-www-form-urlencoded"}, urllib.parse.urlencode(form).encode()
        )
        try:
            tokens = json.loads(raw or b"{}")
        except ValueError:
            tokens = {}
        if status != 200:
            raise ZoikoSignInError(str(tokens.get("error", "token_failed")), f"token request answered {status}")

        claims = self._check_id_token(meta, tokens.get("id_token"), session.nonce)
        userinfo = None
        if tokens.get("access_token") and meta.get("userinfo_endpoint"):
            status, info = self._get_json(meta["userinfo_endpoint"], {"authorization": f"Bearer {tokens['access_token']}"})
            if status == 200:
                if info.get("sub") != claims.get("sub"):
                    raise ZoikoSignInError("subject_mismatch", "userinfo is for a different person")
                userinfo = info
        return {"claims": claims, "userinfo": userinfo, "tokens": tokens}

    def sign_out_url(self, id_token: str, return_to: str | None = None, state: str | None = None) -> str:
        """Sign out. Returns the address to send the browser to; it ends the person's Zoiko iD sign-in.
        `id_token` is the one you got from finish_sign_in (tokens["id_token"]). `return_to` must be one of the
        "after sign-out" addresses registered for the app; without it the person sees Zoiko iD's own page."""
        meta = self.discovery()
        if not meta.get("end_session_endpoint"):
            raise ZoikoSignInError("not_supported", "this Zoiko iD has no sign-out address")
        if not id_token:
            raise ZoikoSignInError("bad_request", "id_token is needed to say whose sign-in to end")
        q = {"id_token_hint": id_token, "client_id": self.config["client_id"]}
        if return_to:
            q["post_logout_redirect_uri"] = return_to
            if state:
                q["state"] = state
        return f"{meta['end_session_endpoint']}?{urllib.parse.urlencode(q)}"

    def _assertion(self, meta: Mapping[str, Any]) -> str:
        now = int(time.time())
        header = {"alg": "ES256", "typ": "JWT", **({"kid": self.config["key_id"]} if self.config.get("key_id") else {})}
        claims = {
            "iss": self.config["client_id"],
            "sub": self.config["client_id"],
            "aud": meta["token_endpoint"],
            "iat": now,
            "exp": now + 60,
            "jti": _b64u(secrets.token_bytes(16)),
        }
        signing_input = f"{_b64u(json.dumps(header).encode())}.{_b64u(json.dumps(claims).encode())}".encode()
        der = self._key.sign(signing_input, ec.ECDSA(hashes.SHA256()))  # type: ignore[union-attr]
        r, s = decode_dss_signature(der)
        return f"{signing_input.decode()}.{_b64u(r.to_bytes(32, 'big') + s.to_bytes(32, 'big'))}"

    def _check_id_token(self, meta: Mapping[str, Any], id_token: Any, nonce: str) -> dict[str, Any]:
        parts = str(id_token or "").split(".")
        if len(parts) != 3:
            raise ZoikoSignInError("bad_id_token", "no ID token")
        header = json.loads(_unb64u(parts[0]))
        claims = json.loads(_unb64u(parts[1]))
        if header.get("alg") not in ("ES256", "EdDSA"):
            raise ZoikoSignInError("bad_id_token", "unexpected signing algorithm")
        status, jwks = self._get_json(meta["jwks_uri"])
        jwk = next((k for k in jwks.get("keys", []) if k.get("kid") == header.get("kid")), None)
        if status != 200 or jwk is None:
            raise ZoikoSignInError("bad_id_token", "signing key not found")
        signed, sig = f"{parts[0]}.{parts[1]}".encode(), _unb64u(parts[2])
        try:
            if header["alg"] == "ES256":
                key = ec.EllipticCurvePublicNumbers(
                    int.from_bytes(_unb64u(jwk["x"]), "big"), int.from_bytes(_unb64u(jwk["y"]), "big"), ec.SECP256R1()
                ).public_key()
                key.verify(encode_dss_signature(int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")), signed, ec.ECDSA(hashes.SHA256()))
            else:
                ed25519.Ed25519PublicKey.from_public_bytes(_unb64u(jwk["x"])).verify(sig, signed)
        except Exception as e:  # any failure to verify is a refusal
            raise ZoikoSignInError("bad_id_token", "signature does not match") from e
        if _slash(str(claims.get("iss", ""))) != _slash(meta["issuer"]):
            raise ZoikoSignInError("bad_id_token", "wrong issuer")
        aud = claims.get("aud")
        if self.config["client_id"] not in (aud if isinstance(aud, list) else [aud]):
            raise ZoikoSignInError("bad_id_token", "token is for another app")
        if not isinstance(claims.get("exp"), int | float) or claims["exp"] < time.time() - 30:
            raise ZoikoSignInError("bad_id_token", "token expired")
        if claims.get("nonce") != nonce:
            raise ZoikoSignInError("bad_id_token", "nonce does not match")
        return claims
