# Project Brief — P17: Live Auctions with Proxy Bidding & Anti-Sniping

Source: P17 catalog sheet (Romanian original preserved verbatim).

- **Pe scurt:** platformă de licitații în timp real pentru o comunitate reală (licitație caritabilă, vânzare de obiecte în cămin, târg studențesc): loturi, oferte live, oferte-proxy cu maxim automat, prelungire anti-sniping, notificări și decontare.
- **Input uman obligatoriu:** Licitație reală pe live, min 10 loturi de la oameni reali, min 8 ofertanți reali, durată min 3 zile -> `EVENT.md` + interviu cu 3 participanți după (și reguli de decontare dacă e ONG) -> `INTERVIEW.md`.
- **Cerințe funcționale (must):**
  1. Loturi cu poze, descriere, preț de pornire, increment minim (fix sau pe trepte), ora de start și de final; vânzător per lot.
  2. Oferte live: toți cei care privesc lotul văd noua ofertă și noul minim fără refresh, în sub o secundă.
  3. Oferta-proxy: utilizatorul își setează maximul; sistemul licitează în numele lui doar cât e nevoie, până la maxim.
  4. Anti-sniping: o ofertă în ultimele N minute prelungește licitația cu N minute; toți clienții văd același timp rămas.
  5. Notificări: ai fost depășit, lotul urmărit se termină în 10 minute, ai câștigat.
  6. Urmărire de loturi, istoric de oferte public (anonimizat: `"ofertant 3"`), pagină de profil cu loturile câștigate / vândute.
  7. Decontare: câștigătorul primește instrucțiuni; vânzătorul / admin marchează `"plătit"` și `"predat"`; raport final (sume, taxa organizației dacă există).
  8. Roluri: ofertant, vânzător, admin.
- **Cerințe tehnice specifice:**
  1. WebSocket (sau SSE + POST) cu reconectare și resincronizare a stării lotului (ultima ofertă, timp rămas) după pierderea conexiunii.
  2. Ceasul serverului e singurul adevăr: timpul rămas se trimite ca `"se termină la T"` și se calculează în client cu offset-ul măsurat.
  3. Plasarea ofertei e serializată per lot (lock sau tranzacție serializabilă); test cu 20 de oferte concurente determinist.
  4. Închiderea loturilor o face un job, nu ultima cerere a unui client.
- **Twist (două proxy-uri în aceeași secundă):**
  Când A are proxy 100 și B pune proxy 120, B conduce cu 100 + increment (nu cu 120); când B pune proxy 100 egal cu A, A rămâne în frunte (a venit primul); la increment pe trepte, saltul se calculează pe treapta prețului curent; când două proxy-uri sosesc simultan, rezultatul e determinist dintr-o ordine definită și persistată. Prelungirea anti-sniping se aplică o singură dată per ofertă, iar un lot nu se închide cât timp există oferte neprocesate în coadă.
