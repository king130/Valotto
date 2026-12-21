# VALOTTO

Fan-made VALORANT skin lottery. Static site on GitHub Pages, data in Supabase.

## Discord login

Players sign in with Discord. Admin still uses email and password at `https://king130.github.io/Valotto/admin`.

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and create an application.
2. Open **OAuth2**. Copy the **Client ID** and **Client Secret**.
3. Add this redirect URL in Discord: `https://tuldrpsizqhqwfoghfch.supabase.co/auth/v1/callback`
4. In Supabase, open **Authentication → Providers → Discord**. Paste the Client ID and Client Secret, then enable the provider.
5. In **Authentication → URL Configuration**, set the Site URL to `https://king130.github.io/Valotto/` and add the same address under Redirect URLs.
6. In the Discord application, open **General Information** and paste these links:
   - Terms of Service URL: `https://king130.github.io/Valotto/terms.html`
   - Privacy Policy URL: `https://king130.github.io/Valotto/privacy.html`

Anonymous sign-in can stay disabled. The site no longer uses it.
