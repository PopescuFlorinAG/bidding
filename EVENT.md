# EVENT — Live 3-Day Community Auction (P17)

> **Status:** Pre-deployment initial setup only. The live 3-day auction will run **after deployment**. No lots, bidders, bids, or settlement outcomes are invented here; post-event facts will be recorded once `Q-003`, `Q-004`, and `Q-005` are answered.

## 1. Initial Real-World Setup
- **Community / Cause:** Active online Discord / roleplay server that already uses its own virtual server currency (**Tokens**) and regularly runs item Auctions among Participants.
- **Lot Source:** Real Participants listing **10+ fictional / roleplay items** (with artwork/screenshots, descriptions, and lore).
- **Participants Target:** **8+ real Participants** participating as Bidders and Sellers.
- **Duration Target:** Minimum **3 days** live.
- **Currency & UI Language:** Integer **Tokens**; **English** UI.
- **Increment Rules:** Configured per Lot at creation:
  - **Fixed:** default `1 Token`.
  - **Tiered:** default table based on current price (`0–99` Tokens: `+1`; `100–499` Tokens: `+5`; `500+` Tokens: `+10`).
  - Any integer Bid `>= current_price + min_increment` is accepted.
- **Anti-Sniping:** Configurable per Lot with global default `N = 2` minutes (extends `ends_at` by `N` minutes once per submitted bid event when a valid bid changes the leading price/bidder within the final `N` minutes).
- **Reserve Price:** None (every Lot sells to the highest valid Bid `>= starting_price`, or closes unsold if there are no Bids).
- **Settlement Rules:**
  - **Organization / Server Fee:** `0%` (`0 Tokens`; included as a column in the final settlement report).
  - **Payment Deadline:** `24 hours` after Lot close.
  - **Handover & Payment Flow:** Winner sees the Seller's Discord username/handle to DM on Discord for Token transfer and RP item handover. Seller or Admin marks the Lot **Paid** and **Handed Over** in the app.

## 2. Live Event Execution (Pending Post-Deployment — see Q-003, Q-004, Q-005)
- **Room Code & Schedule:** _Pending (`Q-003`)_
- **Actual Lots Listed (min 10):** _Pending (`Q-004`)_
- **Actual Bidders Participated (min 8):** _Pending (`Q-005`)_
- **Settlement Summary & Report Export:** _Pending (`Q-005`)_
