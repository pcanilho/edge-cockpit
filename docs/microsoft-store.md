# Microsoft Store package

Every App workflow run builds `Edge-Cockpit-<version>.msix` (artifact `edge-cockpit-msix`), installs a test-signed copy on the runner and checks that the app starts from it. Releases on GitHub are unchanged.

The package is unsigned: the Store signs MSIX packages itself, so no certificate is needed. It can't be installed outside the Store as it is.

## Submitting

1. Open a Partner Center account and reserve the name **Edge Cockpit**.
2. Under Product identity, copy `Package/Identity/Name`, `Package/Identity/Publisher` and `Package/Properties/PublisherDisplayName` into the repository variables `MSIX_NAME`, `MSIX_PUBLISHER` and `MSIX_PUBLISHER_NAME`.
3. Run the App workflow, download `edge-cockpit-msix` and upload the `.msix` to a new submission (product type MSIX).
4. Justify the restricted capabilities: `runFullTrust` (desktop app: sends keys to the game, reads Game.log) and `unvirtualizedResources` (writes `GRPC_CLIENT_SERVER_ENABLED` to the user environment so the game turns on its telemetry API).

`STORE_ID` in `site/build.py` shows the Store badge on the site; empty hides it.

Listing rules: no "Star Citizen" in the title or search terms, no ship art in screenshots, privacy policy URL `https://edge-cockpit.com/privacy.html`, and a note that this is an unofficial fan app.

## Updates

A release run also sends its MSIX to the Store as a new submission (`store.yml`), which goes live once it passes certification. The listing stays as it is in Partner Center. The job is skipped until these repository secrets are set. To send a release again, run the **Store** workflow with the App run's ID and version.

Everything is done in Partner Center, signed in as the account owner:

1. [Tenants](https://partner.microsoft.com/dashboard/account/TenantSetup) (gear icon > Account settings > Tenants; on a phone the buttons sit under **…**): **Create Microsoft Entra ID**. An individual account signs in with a personal Microsoft account, which has no tenant, so a free one is created here. Sign in to Partner Center again with the new tenant's admin if asked.
2. [Microsoft Entra applications](https://partner.microsoft.com/dashboard/account/v3/usermanagement#apps) (Account settings > User management): **Add Microsoft Entra application** > **Create Microsoft Entra application**, any name, role **Manager**.
3. Open the new application: it shows the Tenant ID and Client ID. **Add new key** shows the key once; copy it.
4. [Legal info](https://partner.microsoft.com/dashboard/account/v3/organization/legalinfo#mpn) shows the Seller ID.

| Secret | Value |
| --- | --- |
| `STORE_TENANT_ID` | Tenant ID (step 3) |
| `STORE_CLIENT_ID` | Client ID (step 3) |
| `STORE_CLIENT_SECRET` | Key (step 3) |
| `STORE_SELLER_ID` | Seller ID (step 4) |
| `STORE_APP_ID` | Store ID (Product identity) |

## What differs in the Store copy

- No self-update: the Store updates it.
- Start with Windows uses the package's startup task (Settings > Apps > Startup).
- Game link on Windows 10: the app shows the `setx` command to run; Windows 11 works as usual.
- The phone server's firewall rules come with the package, so Windows doesn't ask.
- Settings live in the package's own storage and go when it's removed.
