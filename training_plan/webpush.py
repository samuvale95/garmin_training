"""Web Push delivery: RFC 8030 (protocol), 8291 (payload encryption), 8292 (VAPID).

Built on `cryptography`, `PyJWT` and `httpx`, already dependencies, so that the request
goes exactly where the address check said it would: the endpoint is a URL chosen by the
client, and the server must not be talked into calling its own network (SSRF).

- Only `https` on port 443, no credentials, and every address the name resolves to is
  public. The check runs again at send time and the connection is made to the checked
  address (with the real name for TLS), so a DNS answer that changes in between cannot
  redirect it.
- No redirects and no proxy from the environment.

Endpoints are capability URLs and keys are secrets: nothing here logs them.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import ipaddress
import os
import socket
import ssl
import time
from dataclasses import dataclass
from typing import Literal

import httpx
import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ENV_PUBLIC = "PASSO_VAPID_PUBLIC_KEY"
ENV_PRIVATE = "PASSO_VAPID_PRIVATE_KEY"
ENV_SUBJECT = "PASSO_VAPID_SUBJECT"

ALLOWED_PORTS: tuple[int | None, ...] = (None, 443)
MAX_ENDPOINT_LENGTH = 2048
TIMEOUT_S = 10.0
_NAT64 = ipaddress.ip_network("64:ff9b::/96")

# `unknown`: the request may have reached the push service, so it must not be repeated.
Outcome = Literal["sent", "gone", "retry", "failed", "unknown"]


class InvalidSubscription(ValueError):
    pass


def b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def b64url_decode(text: str) -> bytes:
    try:
        return base64.b64decode(text + "=" * (-len(text) % 4), altchars=b"-_", validate=True)
    except (binascii.Error, ValueError) as exc:
        raise InvalidSubscription("Chiave non valida.") from exc


def _public_bytes(key: ec.EllipticCurvePublicKey) -> bytes:
    return key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def private_key_from(text: str) -> ec.EllipticCurvePrivateKey:
    raw = b64url_decode(text)
    if len(raw) != 32:
        raise InvalidSubscription("Chiave non valida.")
    return ec.derive_private_key(int.from_bytes(raw, "big"), ec.SECP256R1())


def _public_key_from(raw: bytes) -> ec.EllipticCurvePublicKey:
    if len(raw) != 65 or raw[0] != 4:
        raise InvalidSubscription("Chiave non valida.")
    try:
        return ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), raw)
    except ValueError as exc:
        raise InvalidSubscription("Chiave non valida.") from exc


# ---- server identity ------------------------------------------------------------------------


@dataclass(frozen=True)
class Vapid:
    public_key: str
    private_key: ec.EllipticCurvePrivateKey
    subject: str


def vapid_from_env() -> Vapid | None:
    """The configured key pair, or None when notifications cannot work: a variable is
    missing, or the two keys do not belong together."""
    public = (os.getenv(ENV_PUBLIC) or "").strip().rstrip("=")
    private = (os.getenv(ENV_PRIVATE) or "").strip()
    subject = (os.getenv(ENV_SUBJECT) or "").strip()
    if not public or not private or not subject.startswith(("mailto:", "https:")):
        return None
    try:
        key = private_key_from(private)
    except ValueError:
        return None
    if b64url_encode(_public_bytes(key.public_key())) != public:
        return None
    return Vapid(public, key, subject)


def generate_keys() -> tuple[str, str]:
    """A new (public, private) pair in the format the two variables expect."""
    key = ec.generate_private_key(ec.SECP256R1())
    private = key.private_numbers().private_value.to_bytes(32, "big")
    return b64url_encode(_public_bytes(key.public_key())), b64url_encode(private)


def vapid_header(vapid: Vapid, url: httpx.URL, now: float | None = None) -> str:
    audience = f"{url.scheme}://{url.netloc.decode('ascii')}"
    claims = {"aud": audience, "exp": int(now or time.time()) + 12 * 3600, "sub": vapid.subject}
    token = jwt.encode(claims, vapid.private_key, algorithm="ES256")
    return f"vapid t={token}, k={vapid.public_key}"


# ---- the subscription's own data ------------------------------------------------------------


def validate_keys(p256dh: str, auth: str) -> None:
    _public_key_from(b64url_decode(p256dh))
    if len(b64url_decode(auth)) != 16:
        raise InvalidSubscription("Chiave non valida.")


def _is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address.split("%", 1)[0])
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            ip = ip.ipv4_mapped
        elif ip in _NAT64:
            ip = ipaddress.ip_address(ip.packed[-4:])
    return ip.is_global and not ip.is_multicast and not ip.is_reserved


def parse_endpoint(endpoint: str) -> httpx.URL:
    """The URL, with every check that needs no network. Parsed by the same library that
    sends the request, so the two cannot read it differently."""
    refused = InvalidSubscription("Indirizzo di notifica non ammesso.")
    if len(endpoint) > MAX_ENDPOINT_LENGTH or not all("!" <= c <= "~" for c in endpoint) or "\\" in endpoint:
        raise refused
    try:
        url = httpx.URL(endpoint)
    except httpx.InvalidURL as exc:
        raise refused from exc
    if url.scheme != "https" or not url.host or url.userinfo or url.fragment or url.port not in ALLOWED_PORTS:
        raise refused
    return url


def resolve_addresses(host: str) -> list[str]:
    return [info[4][0] for info in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)]


def public_addresses(url: httpx.URL) -> list[str]:
    """The addresses to connect to; refused unless all of them are public. A name that
    does not resolve raises `OSError`."""
    addresses = resolve_addresses(url.host)
    if not addresses or not all(_is_public(address) for address in addresses):
        raise InvalidSubscription("Indirizzo di notifica non ammesso.")
    return list(dict.fromkeys(addresses))


def check_endpoint(endpoint: str) -> None:
    """For a new subscription: well formed and resolving to public addresses only."""
    try:
        public_addresses(parse_endpoint(endpoint))
    except (OSError, UnicodeError) as exc:
        raise InvalidSubscription("Indirizzo di notifica non raggiungibile.") from exc


# ---- encryption and delivery ----------------------------------------------------------------


def _hmac(key: bytes, data: bytes) -> bytes:
    return hmac.new(key, data, hashlib.sha256).digest()


def encrypt(
    payload: bytes,
    p256dh: str,
    auth: str,
    *,
    salt: bytes | None = None,
    sender_key: ec.EllipticCurvePrivateKey | None = None,
) -> bytes:
    """One `aes128gcm` record for this subscription. `salt` and `sender_key` are random
    per message; they are parameters only so the RFC's example can be reproduced."""
    receiver_raw = b64url_decode(p256dh)
    receiver = _public_key_from(receiver_raw)
    salt = salt or os.urandom(16)
    sender_key = sender_key or ec.generate_private_key(ec.SECP256R1())
    sender_raw = _public_bytes(sender_key.public_key())

    shared = sender_key.exchange(ec.ECDH(), receiver)
    info = b"WebPush: info\x00" + receiver_raw + sender_raw
    ikm = _hmac(_hmac(b64url_decode(auth), shared), info + b"\x01")
    prk = _hmac(salt, ikm)
    key = _hmac(prk, b"Content-Encoding: aes128gcm\x00\x01")[:16]
    nonce = _hmac(prk, b"Content-Encoding: nonce\x00\x01")[:12]

    sealed = AESGCM(key).encrypt(nonce, payload + b"\x02", None)
    return salt + (4096).to_bytes(4, "big") + bytes([len(sender_raw)]) + sender_raw + sealed


def _ssl_context() -> ssl.SSLContext:
    return ssl.create_default_context()


def send(endpoint: str, p256dh: str, auth: str, payload: bytes, vapid: Vapid, *, ttl: int) -> Outcome:
    try:
        url = parse_endpoint(endpoint)
        addresses = public_addresses(url)
        body = encrypt(payload, p256dh, auth)
    except InvalidSubscription:
        return "failed"
    except (OSError, UnicodeError):
        return "retry"

    headers = {
        "Host": url.netloc.decode("ascii"),
        "Authorization": vapid_header(vapid, url),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": str(ttl),
        "Urgency": "normal",
    }
    for address in addresses[:4]:
        try:
            with httpx.Client(verify=_ssl_context(), trust_env=False, timeout=TIMEOUT_S, follow_redirects=False) as client:
                request = client.build_request(
                    "POST", url.copy_with(host=address), headers=headers, content=body,
                    extensions={"sni_hostname": url.host},
                )
                # Streamed and never read: only the status matters.
                response = client.send(request, stream=True)
                status = response.status_code
                response.close()
        except (httpx.ConnectError, httpx.ConnectTimeout):
            continue  # nothing was sent: the next address, or a later run
        except httpx.HTTPError:
            return "unknown"
        if status in (200, 201, 202):
            return "sent"
        if status in (404, 410):
            return "gone"
        if status == 429 or status >= 500:
            return "retry"
        return "failed"
    return "retry"
