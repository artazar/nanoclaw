---
name: yandex-disk
description: Store files on Yandex Disk and share them as links with the `yadisk` tool. Use it to send files that are too big for Telegram (over 20MB) or that failed to arrive as an attachment, when asked to save or share something "on the Disk / Яндекс Диск", or to fetch a file kept there earlier. Not every group has access — the tool says so if this one doesn't.
allowed-tools: Bash(yadisk:*)
---

# Yandex Disk with `yadisk`

```bash
yadisk upload <local-file> [remote-name]    # upload + print a public link
yadisk ls [remote-dir]                      # list this group's files
yadisk link <remote-name>                   # public link for an existing file
yadisk download <remote-name> <local-file>  # fetch a file into the workspace
yadisk rm <remote-name>                     # delete (goes to the Disk trash)
yadisk info                                 # show this group's folder
```

Each group has its own folder on the owner's Yandex Disk
(`Приложения/<app>/<group>/`); remote names are relative to it. Authentication
is handled for you — never look for or ask about a token.

## When to use it

- **Large files.** Telegram attachments over ~20MB upload slowly and often fail;
  above 50MB they are impossible. For those, upload to the Disk and send the
  link as a normal message instead of `send_document`.
- **Failed deliveries.** If the user says an attachment did not arrive, don't
  keep re-sending or splitting/compressing it — upload it and send the link.
- **Explicit requests** to save, keep or share something on Yandex Disk, or to
  get a file the user put in this group's Disk folder.

Keep original quality: upload the file as-is, don't compress it first.

## Example

```bash
yadisk upload /workspace/group/attachments/Урок_9.pptx
# Uploaded 14.8 MB in 9.3s → app:/telegram_yaroslava/Урок_9.pptx
# Public link: https://yadi.sk/d/AbCdEf
```

Then reply with the link, e.g. "Урок 9 на Яндекс Диске: https://yadi.sk/d/AbCdEf".

Public links work for anyone who has them, without logging in. Don't upload
anything private that the user wouldn't want shared by link.

## If it fails

- "not enabled for this group" — this group has no Disk access. Tell the user
  and fall back to `send_document` (or splitting the file).
- Other errors — retry once; if it still fails, report the error text.
