import base64
import hashlib
import json
import time
import urllib.parse

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature, encode_dss_signature

from zoiko_sign_in import ZoikoSignIn, ZoikoSignInError

BASE = "https://id.example"
b64u = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()  # noqa: E731


def jwt(claims, key, kid="token-1"):
    h = b64u(json.dumps({"alg": "ES256", "typ": "JWT", "kid": kid}).encode())
    p = b64u(json.dumps(claims).encode())
    r, s = decode_dss_signature(key.sign(f"{h}.{p}".encode(), ec.ECDSA(hashes.SHA256())))
    return f"{h}.{p}.{b64u(r.to_bytes(32, 'big') + s.to_bytes(32, 'big'))}"


class Provider:
    """A small stand-in for Zoiko iD: discovery, key set, token and userinfo, checking PKCE and the signed proof."""

    def __init__(self):
        self.key = ec.generate_private_key(ec.SECP256R1())
        n = self.key.public_key().public_numbers()
        self.jwk = {"kty": "EC", "crv": "P-256", "kid": "token-1", "alg": "ES256",
                    "x": b64u(n.x.to_bytes(32, "big")), "y": b64u(n.y.to_bytes(32, "big"))}
        self.challenge = self.nonce = None
        self.tamper = False
        self.last_form = {}

    def __call__(self, method, url, headers, body):
        path = urllib.parse.urlsplit(url).path
        if path == "/.well-known/openid-configuration":
            return 200, json.dumps({"issuer": BASE, "authorization_endpoint": f"{BASE}/oauth2/authorize", "token_endpoint": f"{BASE}/oauth2/token",
                                    "jwks_uri": f"{BASE}/oauth2/jwks", "userinfo_endpoint": f"{BASE}/oauth2/userinfo",
                                    "end_session_endpoint": f"{BASE}/connect/endsession"}).encode()
        if path == "/oauth2/jwks":
            return 200, json.dumps({"keys": [self.jwk]}).encode()
        if path == "/oauth2/userinfo":
            return 200, json.dumps({"sub": "pair-1", "email": "a@example.com"}).encode()
        if path == "/oauth2/token":
            form = dict(urllib.parse.parse_qsl(body.decode()))
            self.last_form = form
            if form["code"] != "good" or b64u(hashlib.sha256(form["code_verifier"].encode()).digest()) != self.challenge:
                return 400, b'{"error":"invalid_grant"}'
            now = int(time.time())
            signer = ec.generate_private_key(ec.SECP256R1()) if self.tamper else self.key
            idt = jwt({"iss": BASE, "sub": "pair-1", "aud": form["client_id"], "iat": now, "exp": now + 300, "nonce": self.nonce}, signer)
            return 200, json.dumps({"id_token": idt, "access_token": "at-1"}).encode()
        return 404, b"{}"


def config(**extra):
    return {"issuer": BASE, "client_id": "app-1", "redirect_uris": ["http://127.0.0.1:4001/callback"], "token_endpoint_auth_method": "none", **extra}


def begin(zoiko, provider, **kw):
    url, session = zoiko.start_sign_in(**kw)
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
    provider.challenge, provider.nonce, provider.tamper = q["code_challenge"], session.nonce, False
    return url, q, session


def test_builds_a_sign_in_address_with_pkce_state_and_nonce():
    p = Provider()
    url, q, _ = begin(ZoikoSignIn(config(), http=p), p, scope="openid email")
    assert url.startswith(f"{BASE}/oauth2/authorize?")
    assert q["code_challenge_method"] == "S256" and q["client_id"] == "app-1" and q["scope"] == "openid email"
    assert q["state"] and q["nonce"]


def test_finishes_a_sign_in_checks_the_token_and_reads_userinfo():
    p = Provider()
    z = ZoikoSignIn(config(), http=p)
    _, _, s = begin(z, p)
    r = z.finish_sign_in(f"http://127.0.0.1:4001/callback?code=good&state={s.state}&iss={urllib.parse.quote(BASE)}", s)
    assert r["claims"]["sub"] == "pair-1" and r["userinfo"]["email"] == "a@example.com"
    assert "client_assertion" not in p.last_form


def test_a_server_app_sends_a_signed_proof_the_server_can_read():
    p = Provider()
    mine = ec.generate_private_key(ec.SECP256R1())
    pem = mine.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    z = ZoikoSignIn(config(token_endpoint_auth_method="private_key_jwt", key_id="k1"), pem, http=p)
    _, _, s = begin(z, p)
    z.finish_sign_in(f"?code=good&state={s.state}", s)
    h, c, sig = p.last_form["client_assertion"].split(".")
    pad = lambda t: t + "=" * (-len(t) % 4)  # noqa: E731
    header, claims = json.loads(base64.urlsafe_b64decode(pad(h))), json.loads(base64.urlsafe_b64decode(pad(c)))
    assert (header["alg"], header["typ"], header["kid"]) == ("ES256", "JWT", "k1")
    assert claims["iss"] == "app-1" and claims["aud"] == f"{BASE}/oauth2/token" and len(claims["jti"]) >= 8 and claims["exp"] - claims["iat"] <= 300
    raw = base64.urlsafe_b64decode(pad(sig))
    mine.public_key().verify(encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big")), f"{h}.{c}".encode(), ec.ECDSA(hashes.SHA256()))


def code_of(excinfo):
    return excinfo.value.code


def test_refuses_an_error_answer_a_wrong_state_or_a_wrong_issuer():
    p = Provider()
    z = ZoikoSignIn(config(), http=p)
    _, _, s = begin(z, p)
    with pytest.raises(ZoikoSignInError) as e:
        z.finish_sign_in("?error=access_denied", s)
    assert code_of(e) == "access_denied"
    with pytest.raises(ZoikoSignInError) as e:
        z.finish_sign_in("?code=good&state=other", s)
    assert code_of(e) == "state_mismatch"
    with pytest.raises(ZoikoSignInError) as e:
        z.finish_sign_in(f"?code=good&state={s.state}&iss=https://evil.example", s)
    assert code_of(e) == "issuer_mismatch"


def test_refuses_a_token_signed_with_another_key_or_with_a_foreign_nonce():
    p = Provider()
    z = ZoikoSignIn(config(), http=p)
    _, _, s = begin(z, p)
    p.tamper = True
    with pytest.raises(ZoikoSignInError) as e:
        z.finish_sign_in(f"?code=good&state={s.state}", s)
    assert code_of(e) == "bad_id_token"
    _, _, s = begin(z, p)
    p.nonce = "someone-else"
    with pytest.raises(ZoikoSignInError) as e:
        z.finish_sign_in(f"?code=good&state={s.state}", s)
    assert code_of(e) == "bad_id_token"


def test_refuses_a_bad_connection_file_or_an_unregistered_return_address():
    with pytest.raises(ZoikoSignInError) as e:
        ZoikoSignIn({"issuer": BASE})
    assert code_of(e) == "bad_config"
    with pytest.raises(ZoikoSignInError) as e:
        ZoikoSignIn(config(token_endpoint_auth_method="private_key_jwt"))
    assert code_of(e) == "bad_config"
    with pytest.raises(ZoikoSignInError) as e:
        ZoikoSignIn(config(), http=Provider()).start_sign_in(redirect_uri="https://evil.example/cb")
    assert code_of(e) == "bad_config"


def test_builds_a_sign_out_address_from_the_id_token():
    p = Provider()
    z = ZoikoSignIn(config(), http=p)
    plain = urllib.parse.urlsplit(z.sign_out_url("a.b.c"))
    assert plain.path == "/connect/endsession"
    q = dict(urllib.parse.parse_qsl(plain.query))
    assert q == {"id_token_hint": "a.b.c", "client_id": "app-1"}
    back = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(z.sign_out_url("a.b.c", "http://127.0.0.1:4001/bye", "s1")).query))
    assert back["post_logout_redirect_uri"] == "http://127.0.0.1:4001/bye" and back["state"] == "s1"
    with pytest.raises(ZoikoSignInError):
        z.sign_out_url("")


def test_from_files_finds_the_private_key_next_to_the_connection_file(tmp_path):
    key = ec.generate_private_key(ec.SECP256R1())
    (tmp_path / "private-key.pem").write_bytes(
        key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    )
    cfg = config(token_endpoint_auth_method="private_key_jwt", key_id="k1", private_key_file="private-key.pem")
    (tmp_path / "zoiko-id-connection.json").write_text(json.dumps(cfg))
    z = ZoikoSignIn.from_files(tmp_path / "zoiko-id-connection.json", http=Provider())
    assert z.config["client_id"] == "app-1"
