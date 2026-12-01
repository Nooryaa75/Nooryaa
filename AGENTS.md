<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Project rules

- Subdirectories have their own AGENTS.md (scripts/AGENTS.md holds the Codemagic and native build rules); read it before changing files there or codemagic.yaml.

- Resolve browser/device language and explicit language choices through src/lib/locale.ts so UI initialization and signup metadata use the same fallback.

- Welcome email after social authentication is mounted once at the root; the authenticated server function derives the recipient from the session and reuses the welcome sender, sent-history check and idempotency key (no duplicates web/native).

- Onboarding renders and saves required profile fields only; optional details stay editable in Mon profil and are not cleared for existing members.
- Registration requirements are shared by onboarding and member access in registration-requirements.ts; save answers before advancing each themed page, and never treat selfie verification or onboarded alone as proof of a complete registration.
- Onboarding uses the themed Shadcn BirthdateCalendar, not device dialogs; retain age limits and date-only storage.
- The member layout rechecks onboarding on every pathname change, but withholds the outlet only until the member is verified once in the session (showAccessGate in src/lib/onboarding-access.ts): later route changes keep the app mounted while the recheck runs in the background, so decks, chats and scroll position survive navigation; onboarding hides member navigation so links cannot bypass completion.

- Store download badges are gated after hydration through the Capacitor bridge (native and admin never mount their link query); they sit directly above the language switcher — auth card on /auth (footer hides them there), shared footer elsewhere — never below the language controls.

- Admin discussions list only pairs with at least one message (likes and exchange requests stay out of the rubric); paginated reads must exhaust all database pages before grouping, and UI pagination must never truncate history.
- Admin language is derived centrally from the current route without overwriting the member's saved locale; admin geographic labels use the canonical French catalog via admin-display so stored profile data stays unchanged.

- Member photo surfaces use PhotoWatermark and data-photo-guard, never admin (admin lightbox watermarked={false}); root ScreenCaptureGuard toggles html.nooryaa-recording on iOS capture so guarded photos hide.
- Push payloads must carry the Android channel id and an APNs sound together (push.server.ts sends `android.channel_id` and `apns.payload.aps.sound`); push.ts records the real device platform (ios/android) in push_tokens so AppUpdateChecker picks the matching app_versions row and store link.

- AppUpdateChecker is mounted once in src/routes/__root.tsx (not in a layout) so native users are prompted on every page, including admin and login screens that admin accounts land on.
- NativeBadgeSync at the root clears the iOS icon through the PushNotifications v6 bridge only after owner-scoped counts confirm no unread notifications or messages, avoiding a native rebuild.
- The runtime translation layer (TranslatedContent.tsx) tracks source and last rendered value: only application-made replacements become new sources, so language switches preserve the French source while dynamic labels stay dynamic; subtrees opt out with data-no-translate.
- Email confirmation uses app.nooryaa.com/verification-email with token_hash in the fragment; native cold/warm links are allowlisted and verified through Auth before onboarding. Android HTTPS App Links use Play SHA-256 association; custom open links never transfer sessions.
- Apparent-age thresholds for photo control live only in src/lib/photo-age.ts; member messages and admin flags follow the verdict, never the raw estimate.
- "Wants children" uses only profiles.wants_children_answer (oui/non/je_ne_sais_pas; old boolean is a read fallback) through src/lib/wants-children.ts, so je_ne_sais_pas counts as answered but never filters or matches.
- Verification selfies are stored in the private verification-selfies bucket before any AI analysis (latest as `<userId>`, every attempt as `<userId>-<timestamp>`), so admins can always view them even when verification fails; admin profile deletion removes all of them.
- Admin list/details fetch only displayed records; translation and selfie URLs load separately.
- Admin profile details use three unframed registration-stage sections, with photos and independently loaded selfies in the post-authentication section; this keeps the display aligned with signup without changing saved data or verification logic.
- Admin profile status Entré/Pas encore entré comes from registrationComplete via adminProfileStatus (src/lib/admin-display.ts), never written to profiles.status; no selfie badge in the list; admin guards cache the admin check briefly while server functions still enforce requireAdminOrThrow.
- photo_removed_at (last photo removed or team-rejected) blocks access until selfie/admin clears it; bare chest blocked in photo-rules.ts.
- Pseudo rules: pseudo.ts + profiles trigger; photos need a visible face (photo-rules.ts); identity checks also use the stored selfie.
- Photo and selfie refusal rules share PHOTO_RULES_PROMPT + photoRuleViolation (photo-rules.ts) so both surfaces refuse the same cases; selfie applies only certain violations (strict=false).
- Selfie needs a stored profile photo first (photo-rules.ts; no photo is not a technical failure). Technical failures (unloadable photos, AI unavailable) never block signup: the server sets photo_verification_status="pending" and logs a moderation event so admins review the stored selfie; photo_verified stays false until verified.
- Daily like limit lives only in the likes trigger (like_usage per Paris day; unliking never refunds); can_message requires mutual likes and reveal.ts canMessage mirrors it.
- SwipeDeck uses saveSwipeDecision to await like acceptance before saving a pass; refused likes must never hide the target on discovery reload.
- Photo/selfie warnings use persistentAlert + memberReason so French-only AI text falls back to a translated message.
- paid-plans.ts showPaidPlans: iOS never shows paid plans/Premium/prices (App Review 3.1.1/5.6); elsewhere only when the admin switch is on. Keep account deletion reachable from Mon compte.
- Moderation events store checked media in media_bucket/media_path (photos: private moderation-media) for the admin detail.
- Conversation retention uses a service-only atomic database purge and a managed daily authenticated callback; queue attachment deletion durably through the Storage API so failures do not orphan files or race message inserts.
- Account retention invitations use the browser-safe account-retention predicate in the deletion dialog; cancellation keeps the account unchanged and immediate deletion remains available.
- Discovery defaults to worldwide; searchScope clears only location constraints when switching to worldwide, retaining other criteria and existing mutual-like chat rules.
- Veiled women's unveiled photo lives only in private unveiled-photos bucket + unveiled_photos (owner-only, shared per viewer via unveiled_photo_grants storage policy); it is a selfie reference and never a public profile photo, so the real image is never sent to non-granted members.
- Account closures store a profile snapshot (pseudo, birthdate, registered_at…) at deletion time because the profile row is deleted; the admin "Comptes supprimés" page analyses it via src/lib/deleted-accounts.ts.
- Deleted-accounts admin page counts only closures from 2026-12-01 (history reset; older rows lack snapshots and stay stored).
