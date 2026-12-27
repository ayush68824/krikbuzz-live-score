# Krikbuzz Live – latest fixes

- Replaced the approximate India and Australia scoreboard icons with dedicated SVG flag assets.
- Added persistent match-event notifications for wickets, innings breaks and simulated demo-cycle resets.
- Added notification list, unread indicator, individual read and mark-all-read APIs and UI.
- Added foreground browser notification permission and display while the application is open.
- Added service-worker push event display and notification-click handling, ready for a future VAPID sender integration.
- Added voice question input using the Web Speech API and spoken AI answers using SpeechSynthesis.
- Added notification and push-subscription database tables and authenticated subscription storage endpoints.

## Known limitation

Background Web Push delivery is not fully implemented: the server does not yet send encrypted Web Push payloads using VAPID credentials. Do not mark background push delivery as complete until a VAPID sender is configured and tested. Browser speech recognition and synthesis vary by browser and platform.
