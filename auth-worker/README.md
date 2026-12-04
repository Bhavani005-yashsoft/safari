# TATKAL SAFARI Auth Worker (Cloudflare Workers Free Tier)

Is folder me aapka private single-user login server (`worker.js`) hai.
- **100% Free** (100,000 requests/day)
- **Kabhi pause nahi hota** (24x7 live)
- **Zero database** (tourist data client ke browser me local rehta hai)

## Deploy Kaise Karein (2 Minute Setup)
1. [dash.cloudflare.com](https://dash.cloudflare.com) par free account banayein -> **Workers & Pages** -> **Create** -> **Create Worker**.
2. `worker.js` ka poora code paste karke **Deploy** karein.
3. Worker **Settings -> Variables and Secrets** me 3 Secrets add karein:
   - `AUTH_EMAIL` = `<your-login-email>`
   - `AUTH_PASSWORD` = `<your-login-password>`
   - `TOKEN_SECRET` = koi bhi random 32+ character string (e.g. `ysfillx-secret-98234-kjhdf8234`)
4. Apna Worker URL (jaise `https://ysfillx-auth.yourname.workers.dev`) copy karein aur extension ke `auth.js` me `workerUrl: ''` ke andar paste kar dein.

*(Note: Jab tak `workerUrl` empty hai, extension local salted hash mode me bhi kaam karta hai.)*
