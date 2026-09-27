# Publishing MonthWise to the App Store

A checklist from zero to "Ready for Sale". The code side is done. What's left are accounts, settings, and pressing Build.

## 0. What you need

- [ ] **Apple Developer Program** membership ($99/year) at [developer.apple.com](https://developer.apple.com/programs/). Enroll as an **organization** to show your company name. That requires a free D-U-N-S number.
- [ ] **A Mac with Xcode** (free from the Mac App Store). No Mac? Use a cloud build service such as **Codemagic**, **Ionic Appflow** or **Xcode Cloud**, which builds from this GitHub repo.
- [ ] **Node.js 20+** on that Mac.
- [ ] A **Privacy Policy** web page, and ideally Terms of Use. Put both URLs in `config.js`.
- [ ] A **RevenueCat** account (free until $2.5k/month in revenue) at [revenuecat.com](https://www.revenuecat.com).

## 1. Create the iOS project (one time, on the Mac)

```bash
git clone https://github.com/Solvane-System/MonthWise.git
cd MonthWise
npm install
npm run ios:add      # builds the app and creates the ios/ Xcode project
git add ios && git commit -m "Add iOS project" && git push
```

Before running this, check the bundle ID in `capacitor.config.json` (`com.solvanesystem.monthwise`). It's permanent once the app is published.

From then on, `npm run ios` rebuilds the app and opens it in Xcode.

## 2. Xcode settings

Open `ios/App/App.xcworkspace` and select the **App** target:

- [ ] **Signing & Capabilities:** choose your Team, and keep "Automatically manage signing".
- [ ] **+ Capability → In-App Purchase.**
- [ ] **+ Capability → Associated Domains:** add `applinks:YOUR-DOMAIN`. This needs your own domain; see step 6.
- [ ] **General:** set the Display Name to `MonthWise`, the Version to `1.0.0` and the Build to `1`.
- [ ] **App icon:** in `App/Assets.xcassets/AppIcon`, drop in `assets/icon-1024.png`.
- [ ] Run it on the simulator (▶) and on your own iPhone, and sign up once end-to-end.

## 3. App Store Connect: create the app

At [appstoreconnect.apple.com](https://appstoreconnect.apple.com), go to **Apps → + → New App**.

- [ ] Platform iOS. Name `MonthWise`. Bundle ID: the one from step 1. SKU: `monthwise`.
- [ ] **App Privacy.** Declare Name and Email address (used for app functionality and linked to the user), and User Content (the tasks and notes). No tracking.
- [ ] **Privacy Policy URL**, **Support URL**, and category **Business** or **Productivity**.

## 4. Subscriptions (Apple In-App Purchase)

1. [ ] App Store Connect: open **Monetization → Subscriptions** and create a group called "MonthWise".
2. [ ] Add six auto-renewable subscriptions. Their IDs must match `config.js → revenuecat.products`:

   | Product ID | Duration | Price (same as the website) |
   |---|---|---|
   | `monthwise.starter.monthly` | 1 month | $25 |
   | `monthwise.starter.yearly` | 1 year | $275 |
   | `monthwise.team.monthly` | 1 month | $49 |
   | `monthwise.team.yearly` | 1 year | $540 |
   | `monthwise.business.monthly` | 1 month | $99 |
   | `monthwise.business.yearly` | 1 year | $1,090 |

   Apple only allows its own price points. These are chosen to match them; if Apple doesn't offer one, pick the nearest and update `config.js` to the same price. Yearly is about 11 × monthly (one month free).
   The 30-day free trial is handled by MonthWise itself, so don't add an Apple introductory offer.
3. [ ] Agreements, Tax and Banking: sign the **Paid Apps** agreement. Purchases won't work without it.
4. [ ] RevenueCat:
   - Create a project and add an iOS app with your bundle ID, plus the App Store Connect API key RevenueCat asks for.
   - Import the six products and put them all in the default Offering.
   - Copy the public iOS API key (`appl_…`) into `config.js → revenuecat.iosApiKey`.
5. [ ] RevenueCat webhook: go to **Integrations → Webhooks**.
   - URL: `https://wglpkcargnkkanuddhdj.supabase.co/functions/v1/revenuecat-webhook`
   - Authorization header: `Bearer <a long random string you make up>`
6. [ ] Give Supabase the same secret. The function is already deployed:
   ```bash
   supabase secrets set --project-ref wglpkcargnkkanuddhdj \
     REVENUECAT_WEBHOOK_AUTH=<the same random string> \
     PRODUCT_PLAN_MAP='{"monthwise.starter.monthly":"starter","monthwise.starter.yearly":"starter","monthwise.team.monthly":"team","monthwise.team.yearly":"team","monthwise.business.monthly":"business","monthwise.business.yearly":"business"}'
   ```
   You can also set these in the Supabase dashboard under **Edge Functions → Secrets**.
7. [ ] Test with a **Sandbox Apple account** (App Store Connect → Users and Access → Sandbox). Buy a plan in the app, and within a few seconds the trial chip disappears. The app also has the **Restore purchases** button Apple requires.

## 5. Submit

- [ ] In Xcode, choose **Product → Archive**, then **Distribute App → App Store Connect**.
- [ ] In App Store Connect, add screenshots from a 6.9" iPhone (and iPad if supported), a description, keywords, and your promo text.
- [ ] **App Review Information.** Create a demo account and workspace with a few tasks, and give Apple its email and password. Mention that subscriptions are optional during the 30-day trial.
- [ ] Attach the subscriptions to the version, then **Submit for Review**. Review usually takes 1–3 days.

Already built in for Apple's rules:
- In-app account deletion (Settings → Account).
- Restore purchases.
- Terms and Privacy links next to the purchase buttons.
- In the app, the marketing page is skipped and web checkout is never shown.
- All code and libraries are bundled inside the app, not loaded from a website.

## 6. Recommended: your own domain

GitHub Pages at `solvane-system.github.io/MonthWise/` works, but invite and password-reset links will open in Safari rather than the app. That still works: people finish in the browser, then sign in to the app. To have links open the app directly:

1. Buy a domain (e.g. `monthwise.app`) and point `app.monthwise.app` at GitHub Pages (Settings → Pages → Custom domain).
2. In `.well-known/apple-app-site-association`, replace `YOUR_TEAM_ID` with your Apple Team ID. You can find it at developer.apple.com → Membership.
3. Set `appUrl` in `config.js`, the Supabase Site URL, and the Xcode Associated Domain (`applinks:app.monthwise.app`) to the new domain.

## Releasing updates

- **Website:** merge to `main`. GitHub Actions publishes it automatically.
- **iPhone app:** run `npm run ios`, bump the Build number in Xcode, then Archive and submit. Updates to the app's code need a new App Store build. Changes in Supabase (data, security rules) apply immediately to both.
