# Trackt on Discord — Privacy Policy

This policy covers the Trackt Discord application and its connection to Trackt. It does not cover independently hosted copies. For questions, contact [the Trackt maintainers on GitHub](https://github.com/pvrnn/Trackt/issues/new). GitHub issues are public. Ask for a private contact channel and leave out personal details, account identifiers and server information.

## Information we use

- **Account linking and sign-in.** We receive your Discord user ID and username to match your accounts. Discord sign-in may also provide your email address, display name and avatar. Trackt stores the account association and OAuth credentials needed for authentication and profile updates. A Discord avatar can become your Trackt profile photo.
- **Commands and profiles.** We process command options, button selections and media searches to answer requests. A profile lookup can show a linked account’s public Trackt information in a channel. Hiding a Discord link on your Trackt profile does not disable Discord profile lookups.
- **Watch parties.** We store server, channel, announcement and host identifiers, selected titles and episodes, timing, party status, participant IDs, responses and response times. Discord voice state tells us who is in the party room when an item finishes. The bot does not record audio or video. It checks enrolled participants against linked accounts and records the movie or episode in Trackt. Viewing history may appear on your public profile.
- **Group picks.** Anyone with the invite URL can see the roster and link status while the lobby is open. We use linked participants’ Trackt preferences to rank suggestions. We store membership, proposals, suggested titles and votes associated with Discord IDs. Only linked participants can open the web ballot. Blind voting hides totals until voting ends.
- **Server settings.** We store server time zones and news feed settings, including channel and creator IDs, filters and delivery position. Operational logs may include identifiers and errors for troubleshooting.

## Visibility and storage

Trackt processes these records on the server running the application. The bot exchanges commands, announcements and responses with Discord. Members who can see a channel can see party details, hosts, attendance responses, reminders and shared profiles. Connection replies are private to the requesting user. Media searches may be sent to the configured catalog. Discord and external image providers may process requests for linked media. [Discord’s Privacy Policy](https://discord.com/privacy) applies to Discord’s own processing.

## Retention and deletion

One-time linking codes expire after ten minutes. Trackt stores their hashes and periodically clears expired records. A new code invalidates the previous one. Bot-only account links remain until disconnected or the associated account is deleted. OAuth connections are managed through Trackt. Viewing history remains until edited or deleted. News feeds can be removed with `/newsfeed remove`.

Party records, responses, votes and some server settings have no automatic expiry. Unlinking does not erase prior viewing history. Deleting your Trackt account removes the linked account record and associated personal library, but separate Discord event records and messages may remain.

To request access, correction or deletion of remaining records, [open a Trackt support request](https://github.com/pvrnn/Trackt/issues/new) asking for a private follow-up. Do not post personal details in the issue. We may ask you to verify control of your account. Never send a password, token or one-time link. For messages stored on Discord, use Discord’s controls or contact a server moderator.
