# issue-tracker

## Ticket numbers

Each ticket has a key such as `DW-42`: its project's prefix and a number. Numbers count up per
project and are never reused. Set a project's prefix when adding it, or later with the **Prefix**
button on its board; changing it renames all that project's keys.

`GET /api/tickets/DW-42` returns one ticket.

## Sign-in

Anyone can view the board. Changing it needs a "Sign in with Google" with an account listed in
`EDITOR_EMAILS`. Google's button gives the page an ID token signed by Google; the server checks
that signature, so no client secret is needed. Settings (see `server/auth.ts`), none of them secret:

| Variable | What it is |
|---|---|
| `GOOGLE_CLIENT_ID` | OAuth client ("Web application") from Google Cloud, with the site's address as an authorised JavaScript origin |
| `EDITOR_EMAILS` | Comma-separated Google accounts allowed to edit |
| `APP_URL` | Public address; `https://` makes the session cookie Secure |
| `SESSION_SECRET` | Optional. Otherwise a random one is made once and kept in `server/data/session-secret`; deleting that file signs everyone out |

Without `GOOGLE_CLIENT_ID` and `EDITOR_EMAILS` nobody can sign in and the board is read-only.
`start-local.ps1` sets `AUTH_DISABLED=true`, so everyone can edit when running locally.
