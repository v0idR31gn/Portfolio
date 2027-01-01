# Portfolio CMS setup

## Current status

The portfolio is connected to the Supabase project **tanmay-portfolio-cms** in the India region. The portfolio database, owner mapping, MFA-aware RLS, public/private certificate buckets, and Tanmay's public seed content are installed. The site's browser configuration contains only the Supabase project URL and its public publishable key; no service-role key or password is in the website.

Supabase public account sign-ups are turned off, TOTP authenticator MFA is enabled, and the Auth site/redirect URL is set to the project's current managed Preview admin route. The portfolio is available in Preview; it has **not** been publicly published.

## Your first login (one last step)

1. Open the invitation email sent to **tanmayd1705@gmail.com**. Check Spam/Junk if it is not in your inbox, then use the invitation link to set your password.
2. In Manus, open the portfolio project's **Preview**, then go to `/admin/`.
3. Sign in with that email and the password you just created.
4. When asked, enroll a TOTP authenticator app (for example, Google Authenticator, Microsoft Authenticator, or 1Password) and enter its current code. The admin requires this MFA verification before it allows edits or private-media access.

If the invitation link sends you somewhere unusable instead of showing a password screen, return to Preview → `/admin/` and choose **Forgot password** to request a new reset link; its redirect is now configured for Preview.

The invite email has been sent and the account is present in Supabase; the owner must accept it and choose their own password. No password was created or shared by Manus.

## Managing content and certificate files

The initial public portfolio data was seeded from the supplied site. New content and uploaded certificate files are private by default. In the admin, explicitly publish the material that visitors should see. Supported certificate formats are PDF, JPEG and PNG, up to 10 MB each. Private originals stay in the private bucket; publishing creates a separate public copy. Unpublishing or deleting through the admin removes its public copy first. The database also blocks unsafe visibility changes while a public file remains attached.

The email/contact link in the portfolio is public profile information. Change or hide it from the admin if you do not want it displayed.

## Project files and future deployment

- `public/config.js` contains the browser-safe Supabase URL and publishable key. Publishable keys may be visible in client code; never replace it with a service-role key.
- `supabase/migrations/001_portfolio_cms.sql` is the reusable schema/seed template. It contains an `OWNER_EMAIL` placeholder for a **new** Supabase project. The migration has already been applied to the connected project using the invited owner account; do not run it a second time on this database.
- This project currently runs in managed Preview and has not been published. If you later use a different site domain, update Supabase **Authentication → URL Configuration**: set the Site URL to that site's `/admin/` address and add the exact address to Redirect URLs.
- A copy of this guide is available at `/SETUP.md`.
