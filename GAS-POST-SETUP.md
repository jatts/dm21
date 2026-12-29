# GAS POST setup — zaroori, warna login/sync nahi chalega

2026-12-30 fixes ke baad app password/token URL (GET) mein nahi bhejti.
Sab calls POST hain, body JSON hai, Content-Type text/plain hai
(avatar upload pehle se isi tareeqay se chal raha tha).

## GAS side par kya karna hai

Apps Script mein `doPost(e)` ko ye actions handle karne honge,
bilkul waisay jaisay pehle `doGet` karta tha:

- `login`      — playerId, password
- `signup`     — empCode, name, mobile, region, city, brand
- `syncEvents` — playerId, token, scanEvents, adEvents, searchEvents
- `leaderboard`— playerId, token
- `getDbInfo`  — playerId, token, brand, mode
- `uploadAvatar` — pehle se POST hai, waisa hi rakhein

Aasan tareeqa: ek hi handler function banayein jo parameters object le,
`doGet` usay `e.parameter` de, `doPost` usay `JSON.parse(e.postData.contents)` de.
Phir nayi deployment version publish karein (Deploy > Manage deployments > Edit > New version).
URL wahi purana rakhein to app mein kuch badalna nahi parega.

## Coins — server authoritative

App ab `localCoins` nahi bhejti. GAS ko coins khud ginne honge:
scan = -1, ad = +30 (max 90), searchCoin = server ke rule ke mutabiq.
Client ke bheje hue coins par kabhi bharosa na karein.
Response mein `coins` bhejein, app usi ko final maanti hai.

## Test order (merge se pehle)

1. GAS doPost update + new deployment version
2. Is branch ki files test karein: login, signup, leaderboard, scan sync, DB load
3. Sab theek ho to branch main mein merge — tabhi live users ko milega
