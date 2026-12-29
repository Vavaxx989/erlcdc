# Relay update

## Files changed
- `web/src/App.tsx`: exact Login heading and description; local-part email field with fixed `@vavax.fr`; dashboard, channels, contacts, settings and admin navigation/pages; account password update UI.
- `web/src/styles.css`: page layout, navigation, cards, responsive styles and smaller login brand mark.
- `src/server.ts`: authenticated `GET /api/users` endpoint used by Contacts and Administration.

## Notes
- Existing authentication, invitation, channel, message, reaction and Socket.IO flows are retained.
- Password changes use the existing `/api/auth/change-password` endpoint.
- Contacts endpoint returns only public member fields (id, email, display name and role).
- Build verification was not completed in this environment because npm dependencies could not be installed. Run `npm ci` then `npm run build` before deploying.
