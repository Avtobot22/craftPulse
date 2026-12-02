#!/usr/bin/env python3
"""Stage private SMTP.BZ settings for the operator's next QA rollout."""
import getpass
import json
import os
from pathlib import Path
import re
import smtplib
import ssl
import sys
import tempfile


DESTINATION = Path("/var/lib/craftpulse-account-qa/smtp-bz")


def connection(host, port, mode, username, password, sender):
    context = ssl.create_default_context()
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    if mode == "implicit":
        client = smtplib.SMTP_SSL(host, port, timeout=10, context=context)
    else:
        client = smtplib.SMTP(host, port, timeout=10)
    with client:
        if mode == "starttls":
            client.starttls(context=context)
        code, _ = client.ehlo()
        if code != 250 or "PLAIN" not in client.esmtp_features.get("auth", "").upper().split():
            sys.exit("После TLS сервер не предложил AUTH PLAIN.")
        client.auth("PLAIN", lambda challenge=None: f"\0{username}\0{password}")
        code, _ = client.mail(sender)
        if code != 250:
            sys.exit(f"SMTP.BZ отклонил отправителя, SMTP {code}. Проверь адрес и верификацию домена на https://smtp.bz/panel/domain.")
        client.rset()


def main():
    if os.geteuid() != 0 or not sys.stdin.isatty():
        sys.exit("Запусти команду через sudo в интерактивном терминале.")
    directory = DESTINATION
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if directory.is_symlink() or directory.stat().st_uid != 0 or directory.stat().st_mode & 0o077:
        sys.exit("Каталог настроек должен быть доступен только root.")
    print("Открой https://smtp.bz/panel/connect и возьми значения из раздела SMTP.")
    host = input("Имя SMTP-сервера: ").strip().lower()
    if not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*smtp\.bz", host):
        sys.exit("Проверь имя сервера SMTP.BZ в панели.")
    mode = input("Режим (implicit для SSL/TLS или starttls для STARTTLS): ").strip().lower()
    port = input("Порт из панели: ").strip()
    if mode not in ("implicit", "starttls") or not port.isascii() or not port.isdigit() or not 1 <= int(port) <= 65535:
        sys.exit("Проверь защищённый режим и порт.")
    email = input("Существующий адрес отправителя на подтверждённом домене: ").strip()
    if not re.fullmatch(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}", email):
        sys.exit("Ожидается один адрес отправителя.")
    username = input("SMTP-логин из панели: ").strip()
    password = getpass.getpass("SMTP-пароль из панели (ввод скрыт): ")
    if not all(value and value.isascii() and value.isprintable() for value in (username, password)):
        sys.exit("Проверь SMTP-логин и SMTP-пароль.")
    if getpass.getpass("Введи SMTP-пароль ещё раз: ") != password:
        sys.exit("Пароли не совпали.")
    try:
        connection(host, int(port), mode, username, password, email)
    except smtplib.SMTPResponseException as exc:
        sys.exit(f"Проверка SMTP завершилась кодом {exc.smtp_code}.")
    except (OSError, smtplib.SMTPException):
        sys.exit("Не удалось установить и проверить SMTP-соединение.")
    value = {"account_login": {"SMTP_HOST": host, "SMTP_PORT": port, "SMTP_TLS_MODE": mode,
                               "SMTP_FROM": email, "SMTP_USERNAME": username}, "smtp_password": password}
    with tempfile.NamedTemporaryFile(mode="w", dir=directory, delete=False) as staged:
        try:
            os.fchmod(staged.fileno(), 0o600)
            json.dump(value, staged)
            staged.flush()
            os.fsync(staged.fileno())
            os.replace(staged.name, directory / "credentials.json")
        finally:
            Path(staged.name).unlink(missing_ok=True)
    print("TLS, SMTP AUTH и адрес отправителя проверены. Настройки сохранены для следующего выката.")


if __name__ == "__main__":
    main()
