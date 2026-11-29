# Connecting apps

Most apps connect from the phone: Settings > Apps > the app, then follow its steps (a key you make in that app).

## Apps that need a developer app first (whoever runs Theta does this once)

Each needs a developer app registered with the service, and two variables on Railway. The redirect URL is
`https://<your Theta address>/api/apps/<id>/callback`.

| App | Where to register | Variables |
|---|---|---|
| Slack | api.slack.com/apps (User Token Scopes as in `server/app_chat.py`) | SLACK_CLIENT_ID, SLACK_CLIENT_SECRET |
| Spotify | developer.spotify.com/dashboard | SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET |
| Strava | strava.com/settings/api | STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET |
| Fitbit | dev.fitbit.com/apps/new (Personal) | FITBIT_CLIENT_ID, FITBIT_CLIENT_SECRET |
| Zoom | marketplace.zoom.us (General app, user-managed) | ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET |
| Dropbox | dropbox.com/developers/apps (scoped, files.content.read) | DROPBOX_CLIENT_ID, DROPBOX_CLIENT_SECRET |

PROTOS_PUBLIC_URL should be set so the redirect uses Theta's real address.

## Google Sheets and YouTube

They use the existing Google sign-in. In the Google Cloud project that holds GOOGLE_CLIENT_ID: enable the Google
Sheets API and the YouTube Data API v3, and add the `spreadsheets` and `youtube.readonly` scopes to the OAuth consent
screen. Then reconnect Google once in the app.
