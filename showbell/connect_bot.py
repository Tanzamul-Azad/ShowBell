"""Local ShowBell Telegram setup. Never save the BotFather token in files or arguments."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import threading
import tkinter as tk
import urllib.request
from tkinter import messagebox

ROOT = Path(__file__).resolve().parent
HOOK = "https://showbell.pages.dev/api/channel/telegram"


def api(token, method, **values):
    req = urllib.request.Request("https://api.telegram.org/bot" + token + "/" + method,
                                 data=json.dumps(values).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as response:
        result = json.load(response)
        if not result.get("ok"):
            raise ValueError()
        return result["result"]


def install(token):
    me = api(token, "getMe")
    if not me.get("is_bot"):
        raise ValueError()
    hook = api(token, "getWebhookInfo")
    if hook.get("url") not in ("", HOOK):
        return "This bot already has a different webhook. Create a dedicated ShowBell bot."
    if not messagebox.askyesno("ShowBell", "Connect @" + me["username"] + " to ShowBell?\nThe token will go to Cloudflare Worker secrets. Telegram will forward bot messages to ShowBell."):
        return "Cancelled."
    result = subprocess.run(["node", "node_modules/wrangler/bin/wrangler.js", "secret", "put", "TELEGRAM_BOT_TOKEN"],
                            cwd=ROOT, input=token.encode(), capture_output=True, timeout=120,
                            creationflags=subprocess.CREATE_NO_WINDOW,
                            env={**os.environ, "WRANGLER_SEND_METRICS": "false", "WRANGLER_LOG": "error"})
    if result.returncode:
        return "Could not install the Worker secret. Check Wrangler sign-in and retry."
    secret = hashlib.sha256(("showbell-webhook-" + token).encode()).hexdigest()
    api(token, "setWebhook", url=HOOK, allowed_updates=["message", "callback_query"], secret_token=secret)
    if api(token, "getWebhookInfo").get("url") != HOOK:
        return "Telegram could not confirm the webhook. Retry setup."
    return "Connected @" + me["username"] + ". On your phone open showbell.pages.dev → Email & Telegram → Connect Telegram → Start. Tap Send test."


def run(token):
    try:
        text = install(token)
    except Exception:
        text = "Could not complete setup. Check your connection and BotFather token, then try again."
    window.after(0, lambda: finish(text))


def finish(text):
    info.config(text=text)
    connect.config(state="normal")


def begin():
    token = entry.get().strip()
    entry.delete(0, "end")
    if not re.fullmatch(r"\d{5,16}:[\w-]{30,80}", token, re.ASCII):
        finish("Paste the complete token from BotFather.")
        return
    connect.config(state="disabled")
    info.config(text="Checking with Telegram…")
    threading.Thread(target=run, args=(token,), daemon=True).start()


if __name__ == "__main__":
    window = tk.Tk()
    window.title("ShowBell | Telegram")
    window.configure(bg="white", padx=24, pady=20)
    window.resizable(False, False)
    tk.Label(window, text="Connect Telegram", bg="white", font=("Segoe UI", 17, "bold")).pack(anchor="w")
    tk.Label(window, text="Paste the BotFather token for your ShowBell bot.", bg="white", font=("Segoe UI", 11)).pack(pady=10, anchor="w")
    entry = tk.Entry(window, width=46, show="•", font=("Segoe UI", 12))
    entry.pack(ipady=6)
    connect = tk.Button(window, text="Connect bot", bg="#7f3e98", fg="white", font=("Segoe UI", 11, "bold"), command=begin)
    connect.pack(anchor="w", pady=14, ipadx=12, ipady=4)
    info = tk.Label(window, text="Only Telegram and Cloudflare receive the token. Never send it in chat.", wraplength=395, justify="left", bg="white", font=("Segoe UI", 10))
    info.pack(anchor="w")
    entry.focus_set()
    window.mainloop()
