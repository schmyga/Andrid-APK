#!/usr/bin/env python3
"""Ключ подписи Android-приложения (PKCS12) без Java — через библиотеку cryptography.

    pip install cryptography
    python3 tools/make_keystore.py androzon.p12 --alias androzon --password '********'

Эквивалент keytool:
    keytool -genkeypair -v -keystore androzon.p12 -storetype PKCS12 -alias androzon \\
        -keyalg RSA -keysize 2048 -validity 10000 \\
        -dname "CN=Androzon, O=Androzon, C=DE" -storepass '********' -keypass '********'

ВАЖНО:
  • Файл .p12 и пароль — единственный способ обновлять приложение в Google Play
    (upload key) и RuStore. Потеряете ключ — потеряете приложение. Храните копию
    в защищённом месте, в репозиторий не коммитьте (см. .gitignore).
  • Срок действия — 30 лет: Android требует, чтобы сертификат был действителен
    всё время жизни приложения.
  • Для GitHub Actions:  base64 -w0 androzon.p12  → секрет AZ_KEYSTORE_B64
    (остальные секреты — в .github/workflows/build.yml).
"""
import argparse
import datetime
import getpass
import sys

try:
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.hazmat.primitives.serialization import pkcs12
    from cryptography.x509.oid import NameOID
except ImportError:
    print("нужна библиотека cryptography:  pip install cryptography", file=sys.stderr)
    sys.exit(2)


def main() -> int:
    ap = argparse.ArgumentParser(description="Создать ключ подписи Android (PKCS12)")
    ap.add_argument("path", help="файл хранилища, например androzon.p12")
    ap.add_argument("--alias", default="androzon", help="псевдоним ключа (по умолчанию androzon)")
    ap.add_argument("--password", help="пароль хранилища и ключа (иначе спросит)")
    ap.add_argument("--cn", default="Androzon", help="Common Name владельца")
    ap.add_argument("--org", default="Androzon", help="организация")
    ap.add_argument("--country", default="DE", help="двухбуквенный код страны")
    ap.add_argument("--years", type=int, default=30, help="срок действия, лет")
    ap.add_argument("--force", action="store_true", help="перезаписать существующий файл")
    args = ap.parse_args()

    import os
    if os.path.exists(args.path) and not args.force:
        print(f"{args.path} уже существует — используйте --force, если точно нужно перезаписать", file=sys.stderr)
        return 1

    password = args.password or getpass.getpass("Пароль хранилища: ")
    if not password:
        print("пустой пароль недопустим", file=sys.stderr)
        return 1
    if args.password is None and getpass.getpass("Ещё раз: ") != password:
        print("пароли не совпали", file=sys.stderr)
        return 1

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([
        x509.NameAttribute(NameOID.COUNTRY_NAME, args.country),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, args.org),
        x509.NameAttribute(NameOID.COMMON_NAME, args.cn),
    ])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=365 * args.years))
        .sign(key, hashes.SHA256())
    )
    blob = pkcs12.serialize_key_and_certificates(
        name=args.alias.encode("utf-8"),
        key=key,
        cert=cert,
        cas=None,
        encryption_algorithm=serialization.BestAvailableEncryption(password.encode("utf-8")),
    )
    with open(args.path, "wb") as f:
        f.write(blob)
    try:
        os.chmod(args.path, 0o600)
    except OSError:
        pass

    fingerprint = cert.fingerprint(hashes.SHA256()).hex()
    print(f"OK: {args.path}")
    print(f"    alias:      {args.alias}")
    print(f"    действителен до: {cert.not_valid_after_utc.date()}")
    print(f"    SHA-256 отпечаток: {fingerprint}")
    print("    Для GitHub Actions:  base64 -w0 " + args.path + "  → секрет AZ_KEYSTORE_B64")
    return 0


if __name__ == "__main__":
    sys.exit(main())
