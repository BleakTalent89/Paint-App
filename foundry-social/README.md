# Foundry Social

A private scheduler for Obsidian Foundry and Ferrule Co. Upload photos, renders or video. Claude writes the posts. You approve them. Nothing goes out without your approval.

- **Instagram** posts by itself at the scheduled time: single photos, swipeable posts and Reels.
- **TikTok** is finished by hand. At the scheduled time the app shows a card with the file and caption ready to share. TikTok's [rules](https://developers.tiktok.com/docs/en/content-sharing-guidelines) don't accept tools built only for your own accounts, and an unapproved app can only post privately.

Each weekly time has a goal: awareness, product or sales. Claude is told to use only prices and offers saved on a product, and the approval screen warns you about a price it can't match to one. The autopilot never writes a sales post for a product that isn't on sale yet.

## Try it on a computer

Needs [Node.js](https://nodejs.org) 22.13 or newer.

```
cd foundry-social
npm install
cp .env.example .env      # then set APP_PASSWORD and ANTHROPIC_API_KEY
npm run build
npm start                 # http://localhost:4000
```

Everything works here except posting to Instagram, which needs the app to be online.

## Put it online

Use a host that keeps the app running all the time and gives it a persistent disk. Plans that go to sleep will miss posting times.

| Setting | Value |
| --- | --- |
| Root directory | `foundry-social` |
| Build command | `npm install --include=dev && npm run build` |
| Start command | `npm start` |
| Persistent disk | mounted at `/data` |
| `DATA_DIR` | `/data` |
| `PUBLIC_URL` | the https address the host gives you |
| `APP_PASSWORD` | 12 characters or more |
| `ANTHROPIC_API_KEY` | from [platform.claude.com](https://platform.claude.com) |
| `NTFY_URL` | optional phone alerts, see `.env.example` |

Run one copy only. Two copies sharing a disk could disagree about what has been posted.

Put keys in the host's settings, never in this repository.

## Connect Instagram

The account must be a business or creator account. Meta changes its menus often, so the names may differ slightly.

1. At [developers.facebook.com](https://developers.facebook.com/apps), create an app and add the Instagram product.
2. Open **API setup with Instagram login** and add your account. Accept the invitation in Instagram if it asks.
3. Allow `instagram_business_basic` and `instagram_business_content_publish`.
4. Press **Generate token** and copy it.
5. In Foundry Social, open **Settings** and paste it under the right brand. Check that the @name shown is yours.

Posting to your own account needs [no app review](https://developers.facebook.com/docs/instagram-platform/overview/). The app renews the connection itself.

## How it avoids mistakes

- Changing an approved post removes the approval.
- If Instagram never confirms a post, the app asks you to look instead of posting again.
- A post more than six hours late is held back.
- Captions with other companies' trademarks, more than 5 hashtags or more than 2,200 characters can't be approved. The trademark list is in `server/rules.js`. It catches common names, not every one.
- Pictures are never cropped. Shapes Instagram doesn't accept are padded, and the preview is the exact picture that gets sent.

## Development

`npm run dev` runs it with live reload at http://localhost:5174. `npm test` runs the tests against stand-ins for Instagram and Claude.

Back up the data folder. It holds the database, your uploads and the Instagram connection, so keep the backup private.
