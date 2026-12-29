# Tidrapporten

Tidrapportering för en IT-konsult: faktisk tid med timer, veckorapporter per mottagare och flex.
En PWA byggd med React, Vite och TypeScript, med Firebase och Cloudflare Pages.

- Planen för första versionen: issue 8
- Varför den är byggd som den är: [`docs/beslut/`](docs/beslut/README.md)
- Hur Claude styrs i repot: [`CLAUDE.md`](CLAUDE.md) och [`.claude/README.md`](.claude/README.md)
- Versionshistorik: [`CHANGELOG.md`](CHANGELOG.md)

## Komma igång

Kräver Node 24.12 eller senare (`.nvmrc`); Cloud Functions kör Node 24.

    npm ci
    npm run dev        # http://localhost:5173, mot emulatorerna (docs/drift.md)
    npm run verify     # typkontroll, lint och enhetstester med täckning
    npm run test:e2e   # Playwright mot emulatorerna (Java 25; första gången: npx playwright install chromium)
    cd android && ./gradlew assembleProvDebug assembleDriftDebug   # Android-skalet (docs/drift.md → Android-appen)
