"""Web Push: the RFC 8291 example, the SSRF guard and delivery to a local fake push
service over real TLS. No request leaves the machine."""

from __future__ import annotations

import datetime as dt
import os
import ssl
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import jwt
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.x509.oid import NameOID

from training_plan import webpush

HOST = "push.example.test"


def browser_keys():
    """(private key, p256dh, auth) as a browser would create them."""
    key = ec.generate_private_key(ec.SECP256R1())
    return key, webpush.b64url_encode(webpush._public_bytes(key.public_key())), webpush.b64url_encode(os.urandom(16))


def decrypt(body: bytes, key, p256dh: str, auth: str) -> bytes:
    salt, id_len = body[:16], body[20]
    sender_raw, sealed = body[21:21 + id_len], body[21 + id_len:]
    shared = key.exchange(ec.ECDH(), webpush._public_key_from(sender_raw))
    info = b"WebPush: info\x00" + webpush.b64url_decode(p256dh) + sender_raw
    ikm = webpush._hmac(webpush._hmac(webpush.b64url_decode(auth), shared), info + b"\x01")
    prk = webpush._hmac(salt, ikm)
    cek = webpush._hmac(prk, b"Content-Encoding: aes128gcm\x00\x01")[:16]
    nonce = webpush._hmac(prk, b"Content-Encoding: nonce\x00\x01")[:12]
    plain = AESGCM(cek).decrypt(nonce, sealed, None)
    assert plain.endswith(b"\x02")
    return plain[:-1]


class FakePush:
    """An HTTPS push service on 127.0.0.1; `status` decides what each path answers."""

    def __init__(self, directory):
        self.requests: list[tuple[str, dict, bytes]] = []
        self.status: dict[str, int] = {}
        key = ec.generate_private_key(ec.SECP256R1())
        name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, HOST)])
        now = dt.datetime.now(dt.timezone.utc)
        cert = (
            x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now - dt.timedelta(days=1))
            .not_valid_after(now + dt.timedelta(days=1))
            .add_extension(x509.SubjectAlternativeName([x509.DNSName(HOST)]), critical=False)
            .sign(key, hashes.SHA256())
        )
        self.cert = directory / "cert.pem"
        self.cert.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
        key_file = directory / "key.pem"
        key_file.write_bytes(key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        ))
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                fake.requests.append((self.path, dict(self.headers), body))
                status = fake.status.get(self.path, 201)
                self.send_response(status)
                if status == 307:
                    self.send_header("Location", "/elsewhere")
                self.send_header("Content-Length", "0")
                self.end_headers()

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(self.cert, key_file)
        self.server.socket = context.wrap_socket(self.server.socket, server_side=True)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def endpoint(self, path: str) -> str:
        return f"https://{HOST}:{self.port}/{path}"


@pytest.fixture
def push_server(tmp_path, monkeypatch):
    """The only way to reach 127.0.0.1: the guard is relaxed here, for this name only."""
    fake = FakePush(tmp_path)
    real_public = webpush._is_public
    monkeypatch.setattr(webpush, "ALLOWED_PORTS", (None, 443, fake.port))
    monkeypatch.setattr(webpush, "resolve_addresses", lambda host: ["127.0.0.1"] if host == HOST else ["10.0.0.1"])
    monkeypatch.setattr(webpush, "_is_public", lambda ip: ip == "127.0.0.1" or real_public(ip))
    monkeypatch.setattr(webpush, "_ssl_context", lambda: ssl.create_default_context(cafile=str(fake.cert)))
    yield fake
    fake.server.shutdown()
    fake.server.server_close()


@pytest.fixture
def vapid(monkeypatch):
    public, private = webpush.generate_keys()
    monkeypatch.setenv(webpush.ENV_PUBLIC, public)
    monkeypatch.setenv(webpush.ENV_PRIVATE, private)
    monkeypatch.setenv(webpush.ENV_SUBJECT, "mailto:test@example.test")
    return webpush.vapid_from_env()


def test_encryption_matches_the_rfc_8291_example():
    body = webpush.encrypt(
        webpush.b64url_decode("V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24"),
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        "BTBZMqHH6r4Tts7J_aSIgg",
        salt=webpush.b64url_decode("DGv6ra1nlYgDCS1FRnbzlw"),
        sender_key=webpush.private_key_from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
    )
    assert webpush.b64url_encode(body) == (
        "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzA"
        "C8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
    )


def test_keys_must_be_present_and_belong_together(monkeypatch, vapid):
    assert vapid is not None
    monkeypatch.setenv(webpush.ENV_PUBLIC, webpush.generate_keys()[0])
    assert webpush.vapid_from_env() is None
    monkeypatch.delenv(webpush.ENV_PUBLIC)
    assert webpush.vapid_from_env() is None
    monkeypatch.setenv(webpush.ENV_PRIVATE, "not a key!")
    monkeypatch.setenv(webpush.ENV_PUBLIC, "x")
    assert webpush.vapid_from_env() is None


@pytest.mark.parametrize("endpoint", [
    "http://93.184.216.34/x",
    "https://127.0.0.1/x",
    "https://[::1]/x",
    "https://[::ffff:127.0.0.1]/x",
    "https://[64:ff9b::a9fe:a9fe]/x",
    "https://169.254.169.254/latest",
    "https://10.1.2.3/x",
    "https://192.168.1.1/x",
    "https://100.64.0.1/x",
    "https://0.0.0.0/x",
    "https://224.0.0.1/x",
    "https://localhost/x",
    "https://93.184.216.34:8000/x",
    "https://user:pass@93.184.216.34/x",
    "https://93.184.216.34/x#frag",
    "https://93.184.216.34\\@127.0.0.1/x",
    "https://93.184.216.34/a b",
    "ftp://93.184.216.34/x",
    "https://" + "a" * 3000,
])
def test_endpoints_that_are_not_public_https_are_refused(endpoint):
    with pytest.raises(webpush.InvalidSubscription):
        webpush.check_endpoint(endpoint)


def test_a_name_is_refused_if_any_of_its_addresses_is_private(monkeypatch):
    monkeypatch.setattr(webpush, "resolve_addresses", lambda host: ["93.184.216.34", "127.0.0.1"])
    with pytest.raises(webpush.InvalidSubscription):
        webpush.check_endpoint("https://push.example.test/x")
    monkeypatch.setattr(webpush, "resolve_addresses", lambda host: ["93.184.216.34", "2606:2800:220:1::1"])
    webpush.check_endpoint("https://push.example.test/x")


def test_delivery_is_encrypted_signed_and_sent_to_the_checked_address(push_server, vapid):
    key, p256dh, auth = browser_keys()
    assert webpush.send(push_server.endpoint("a"), p256dh, auth, b"ciao", vapid, ttl=60) == "sent"
    path, headers, body = push_server.requests[0]
    headers = {name.lower(): value for name, value in headers.items()}
    assert path == "/a" and headers["host"] == f"{HOST}:{push_server.port}"
    assert headers["ttl"] == "60" and headers["content-encoding"] == "aes128gcm"
    assert decrypt(body, key, p256dh, auth) == b"ciao"
    token = headers["authorization"].split("t=")[1].split(",")[0]
    claims = jwt.decode(token, vapid.private_key.public_key(), algorithms=["ES256"], audience=f"https://{HOST}:{push_server.port}")
    assert claims["sub"] == "mailto:test@example.test"


@pytest.mark.parametrize("status,outcome", [(404, "gone"), (410, "gone"), (429, "retry"), (503, "retry"), (403, "failed"), (307, "failed")])
def test_answers_of_the_push_service(push_server, vapid, status, outcome):
    _, p256dh, auth = browser_keys()
    push_server.status["/a"] = status
    assert webpush.send(push_server.endpoint("a"), p256dh, auth, b"x", vapid, ttl=60) == outcome
    assert [path for path, *_ in push_server.requests] == ["/a"]  # redirects are not followed


def test_a_name_that_turns_private_is_never_contacted(push_server, vapid, monkeypatch):
    _, p256dh, auth = browser_keys()
    monkeypatch.setattr(webpush, "resolve_addresses", lambda host: ["10.0.0.1"])
    assert webpush.send(push_server.endpoint("a"), p256dh, auth, b"x", vapid, ttl=60) == "failed"
    assert push_server.requests == []
