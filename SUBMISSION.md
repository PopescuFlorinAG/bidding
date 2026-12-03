# SUBMISSION · P17 · Popescu Florin

- Live URL: https://bidding-sx1u.onrender.com
- Repo: https://github.com/PopescuFlorinAG/bidding
- Conturi / Acces de test: Room Code `1010` (intrare ca Participant/Ofertant cu orice Nickname unic pe tab-ul **Join Room**; Admin PIN nu este inclus în repo din motive de securitate)
- Rulare locală: `docker compose up -d --build` (vezi `README.md`)
- Comanda de teste: `npm test` (`vitest run` — 8 fișiere, 62 teste)
- Client real: Comunitate activă Discord / roleplay cu monedă virtuală proprie (**Tokens**, vezi `EVENT.md` și `INTERVIEW.md`)
- Variabile: increment Fixed (`1 Token`) / Tiered (`0–99` → `+1`, `100–499` → `+5`, `500+` → `+10`), Anti-Sniping `N = 2` min, taxă organizație `0%` (`0 Tokens`), termen plată `24h`

## Self-check Definition of Done

| Item DoD | Status | Dovadă |
|---|---|---|
| Licitație reală, minim 3 zile | PARTIAL | `EVENT.md` pregătit, Room `1010` activ pe URL-ul live; evenimentul real de 3 zile (10+ loturi, 8+ ofertanți) este în curs / post-deploy (`Q-003`, `Q-004`) |
| 20 de oferte concurente, test | OK | `server/tests/concurrency.test.ts` (4 teste deterministe), `server/lib/lock.ts`, `server/services/bidding.ts` |
| Reguli proxy, minim 8 teste | OK | `server/tests/bidding.test.ts` (28 teste), `server/tests/increment.test.ts` (13 teste), `shared/bidding.ts` |
| Resincronizare după deconectare | OK | `client/src/hooks/useAuctionSocket.ts`, `client/src/pages/LotDetailPage.tsx`, `server/ws/hub.ts`, `server/tests/ws.test.ts` |
| Participanți intervievați → decizii | PARTIAL | `docs/agents/DECISIONS.md` (`D-001`–`D-010`); întrebările pregătite în `INTERVIEW.md`, interviurile reale cu 3 participanți urmează după închiderea licitației (`Q-005`) |

## Ce nu am terminat și de ce
- **Evenimentul live de 3 zile (`EVENT.md`) și interviurile post-eveniment (`INTERVIEW.md`):** aplicația și camera `1010` sunt live pe Render cu PostgreSQL persistent, urmând colectarea rezultatelor finale după cele 3 zile și completarea răspunsurilor celor 3 participanți (`Q-003`–`Q-005`).
- **Video demo (3–5 min):** urmează să fie înregistrat pe URL-ul live după popularea loturilor.

## Cum verifici twist-ul în 2 minute
1. Deschide https://bidding-sx1u.onrender.com, intră în Room `1010` cu un nickname (ex. `BidderA`) și creează un Lot live (sau deschide un Lot existent cu increment fix `5` / pe trepte).
2. Din alt browser / fereastră Incognito, intră în Room `1010` ca `BidderB` (vânzătorul nu poate licita pe propriul lot).
3. `BidderA` plasează un **Proxy Bid** de `100` → prețul curent devine `startingPrice` (conduce `Bidder 1`).
4. `BidderB` plasează un **Proxy Bid** de `120` → `BidderB` preia conducerea cu `100 + increment` (ex. `105`), nu cu `120`; dacă un `BidderC` pune `120` egal cu `BidderB`, `BidderB` rămâne în frunte deoarece a ajuns primul în ordine deterministă (`sequence_no`).
