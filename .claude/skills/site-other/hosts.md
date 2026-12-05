# site-other — host notes

Single sightings; promote to a `site-<name>` skill when a host repeats (`blocker-fix` §3).
**Read only the section for your host:** `Grep "^## " hosts.md` for line numbers, then `Read` that range.

## UKG / UltiPro (`recruiting.ultipro.com`)
`recruiting.ultipro.com/<tenant>/JobBoard/…/OpportunityDetail`: **Apply now** → `signin-us.ultipro.com`
(Auth0 log in / **Sign up**: email + password + Continue). Accounts are **per tenant** (org in the Auth0 state):
an account at another UltiPro employer does not sign in here, and "Create or reset your password" sends **no mail**
for an unknown email. → **Sign up**, then panel Autofill (fills email + password, clicks Continue). Before bot
`20e2a17` (2026-11-29) the panel clicked the "Already have an account? Log in" link instead (Auth0's submit has
`value="default"`); reload the extension + the tab if it bounces to /u/login. (Frontier 11-18, Guild Mortgage #43 11-29)
Then the **"Almost there!"** register page: the panel puts the full name in both First and Last → fix with `fill`, tick
Consent and Privacy Policy (leave "Allow AI to score" off), Cloudflare Turnstile passes by itself → Create account.
Application (`OpportunityApply`): resume parse + panel fill most of it. Step 1 → "Save and continue". Fix before Submit:
work-experience **Location ≤ 20 chars** ("McLean, VA"), the **Application Summary ≤ 500 chars** (expand the section; its
error only shows after Submit), the duplicated resume (delete one; upload the cover letter by un-hiding the 2nd `input[type=file]`,
then Document Type = Cover Letter), start date Month is **numeric** ("11"; the parse leaves an old date), essential-requirements
Yes, Ethnic Origin → then Race. Submit → modal "save these changes to your presence?" → **Yes**. Done =
`/OpportunityApply/ApplicationSubmitted` "Thank you! Your application was submitted."

## UKG careers (`apply.ukg.com`)
`apply.ukg.com/careers/apply?pid=<id>` (UKG #205, 2026-11-16). One page, no account.
Panel Autofill **puts the email into the Phone field** and leaves Email flagged: click the field's "Clear"
button, click the field, `type_text` (plain `fill` appends). A **Data Privacy Agreement** modal appears →
"I Agree" (leave job-recommendation emails unchecked). Comboboxes (Country code, Country, State, Yes/No
questions): click, `type_text` the option, then click the `[role=option]` inside the input's
`aria-controls` list. **Start date: "Today" is rejected** ("cannot be in the past", UKG's clock runs a day
ahead) → pick tomorrow. Two "I Accept" consents. Done = `/apply/success` "Thank you for your application".

## JazzHR (`*.applytojob.com`)
`<co>.applytojob.com/apply/<id>/<slug>`; board at `<co>.applytojob.com/apply`. One-page form, the in-page panel
detects it. Resume via "Attach resume". Yes/No answers are checkbox pairs. Required **X (Twitter)** field, many
required essay boxes, **SUBMIT APPLICATION** is a link. **Every form ends in a reCAPTCHA v2 checkbox** (human-only).
The bot fills the form and pauses "A CAPTCHA is on the page"; its own apply tab is closed when the batch moves on.
**On-hold jobs** (TriTech #82, 2026-12-01): the page says "Hiring for this position has been put on hold at this time." and
has no form → Mark skipped as closed before filling anything.
Routine (2026-11-18):
1. Read the bot's tab (ids `resumator-<field>-value`, questionnaire checkboxes `resumator-checkbox-<qid>-1|2`
   = No|Yes); check the **Cover Letter textarea** — it can hold another row's letter (stale-letter bug) — and that
   the row's own letter isn't cut mid-sentence.
2. Open the same URL (without utm) in the **work window**, set the text inputs by script (native setter +
   input/change), unhide `#resumator-resume-value` → `upload_file` → dispatch `change`, tick the Yes/No boxes the
   resume supports, EEO = exact values from `profiles/<id>.md` (never "Decline to answer"; unknown → ask).
3. Ask the user (`Q<n>`) to tick "I'm not a robot" + SUBMIT APPLICATION; Start twice to move the batch on.
4. On "Q<n> done" verify the confirmation text in that tab, then **Mark applied**.
Prison Fellowship (2026-11-18) also requires typing the full legal name to certify and that you have read their
**Statement of Faith** — a personal attestation: ask the user, never sign it.

## BambooHR (`*.bamboohr.com`)
`<co>.bamboohr.com/careers/<id>`: **Apply for This Job** shows a one-page form.
Custom "*" questions are often required (years-of-X, Trailblazer URL). Custom selects: click the button, then the
`[role=option]`. Match the education option exactly ("College - Bachelor of Science", not the first "Bachelor").
The essay textarea ignores `fill`, so click it and `type_text`. Ends with a visible **"I'm not a robot" reCAPTCHA**,
which is human-only. The Submit button sits in the dark footer bar. (USAC, 2026-11-15)

## Rippling (`ats.rippling.com`)
`ats.rippling.com/<co>/jobs/<id>` → **Apply now** → one page (`…/apply?step=application`). Bot fills most and stops
at "step limit".
- Upload the resume first: it parses name, email, phone, company, location. Re-snapshot after each upload (uids change).
- Dropdowns have no options in the a11y tree: click the combobox, ArrowDown and read `aria-activedescendant` until the
  right option is highlighted, then Enter. Hispanic/Latino listbox uses `[role=option]`.
- **Location must be picked from its Google Places suggestion list** ("Falls Church, VA, USA").
- Rating questions: Strong No / No / Yes / Strong Yes radios. Required custom essay → only from the master resume's facts.
  SMS radio; cover letter on the "Drop or select" button.
- **Apply is gated by an invisible Cloudflare Turnstile (`#turnstile-container`)**: a CDP click sends no submit request
  (only `cdn-cgi/challenge-platform` pings) → human-only; leave the filled tab and ask the user to click Apply. If the
  user closes the tab, Start reopens the row and the bot refills it (essay / cover letter / location need redoing).
(Offprem Technology 2026-11-15, e.Republic 2026-11-16.) EBizCharge (via SkipTheDrive) → see SkipTheDrive.

## Jobvite (`jobs.jobvite.com`)
`jobs.jobvite.com/<co>/job/<id>/apply` (Council Advisors #76, 2026-11-16): **Add Resume** opens an "Attachment Options"
dialog → `upload_file` on its ` File` button; same for **Add Cover Letter**; First / Last / Email; **Send Application**
→ `…/applyConfirmation` "Application Sent!". No account, no CAPTCHA seen. The panel shows *Allow auto submit* checked
here — fill by hand rather than panel Autofill if you need to review first.

## CareerPlug (`*.careerplug.com`)
`<co>.careerplug.com/jobs/<id>/apps/new`: one page, no account. Name / email / phone, SMS opt-in radio (rule 5),
Address / City / States combobox (fill "Virginia") / ZIP, Resume + Cover Letter "Upload File" buttons (`upload_file`
works), Recent Job Title / Employer (from the master resume, Avash = Senior Salesforce Specialist / Attain Partners).
**Submit Application** may open a reCAPTCHA v2 image challenge → user (rule 6) — but 2026-11-19 (Lewis) it went
straight to the thank-you page, so always try Submit before asking. Done = "Thank You, <name>! We have received your
information…" at `…/apps/<n>`. Tenant host is `ensisinfo-inc.careerplug.com` (`ensisinfo.` lands on CareerPlug's own
sign-in). Board has several pages: `fetch('/jobs?page=n')` from the tab and match the title to get `/jobs/<id>`.

## Dayforce (`jobs.dayforcehcm.com`)
`jobs.dayforcehcm.com/<co>/candidateportal/jobs/<id>/apply`: use **Apply without an Account**. The SMS dialog defaults
to "do not consent", so just Save. Reject cookies; if the Cookie Preference Center opens, Save it.
Flow: Candidate Info → Questionnaire (1..n pages) → Submit (acknowledgement checkbox + Submit). Invisible reCAPTCHA but
submitting worked.
- **Import Resume** parses name, email, phone, city and *all* employment rows. Each resume row opens as an edit form;
  they close on their own once you save personal info.
- Personal info: Confirm Email, LinkedIn, address, zip, then the antd selects (Preferred Contact, Country, State, How
  did you hear) and **Update Personal Information**. Country and State are searchable: focus, type, Enter. "How did you
  hear" isn't searchable: arrow to the option (ArrowUp wraps to the last one; "himalayas.app" is listed).
- Cover letter: the hidden `#jobPostingApplication_files_coverLetter` needs a style tweak before `upload_file`.
- Questionnaire text inputs sometimes ignore `fill`: focus by id, `type_text`, check the value length.
- Done: `/apply/success` "Congratulations… confirmation number …". References optional. (Parking Management Co, 2026-11-15)
- 2026-12-03 (Koniag KGS #4): close the KGS privacy modal first. The fixed footer covers Next → JS `.click()`. antd
  readonly selects → mousedown on the select + arrows + Enter. Panel Autofill clears Preferred Contact / State / How
  heard / Confirm Email, never fills Address 1 / ZIP and opens a Profile-editor tab per click → fill by hand (bot backlog).
  Questionnaire may ask ANC shareholder status (not in profile → `Q<n>`).

## Oracle Cloud HCM (`*.fa.*.oraclecloud.com`)
`…/hcmUI/CandidateExperience/.../job/<id>` (e.g. SAIC): APPLY NOW → email + terms (click the label text; the checkbox
ignores clicks) → **6-digit code by email** ("Confirm your identity" from "<Co> Careers"; type it into digit box 1) →
one long page.
- **Inactivity timeout:** "Are You Still With Us?" signs you out after a few idle minutes → Search Jobs. Don't stop to
  ask mid-form: collect questions first, or expect to log back in (new code). The draft is kept.
- Import the resume first (contact, work history, education). Then delete wrong / extra rows (only the past 5 years of
  work; no certificates in education). Education needs Degree radio, Major (type + gridcell), Graduated, and a **full**
  date (month + year).
- Dropdowns are grids: click the combobox, then the `gridcell`. Address Line 1 is a lookup: type the street, pick the
  full "…, CITY, STATE, ZIP" cell.
- SAIC questions: gov employment status, work authorization, ex-SAIC, salary band, relocate, active clearance, veteran
  status, e-signature Full Name. Done = redirect to `my-profile` with "Application Received". (SAIC, 2026-11-15)

## ADP Workforce Now (`workforcenow.adp.com`)
`workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=…&jobId=…` (MyComputerCareer, Silotech
2026-11-15; Lewis 2026-11-18): **Apply** → name / email / mobile → **Continue** → "Get your verification code": pick the
**email** radio → code from `SecurityServices_NoReply@adp.com` ("Here's your verification code from ADP"; open the
**newest** one — threads group codes and the old code stays on top of the search for a while) → Verify. Each new apply
tab asks for its **own** code.
- Steps: Personal Information → Resume → Questions → Voluntary Self-ID → Review → Self-Attest & Submit. Later
  applications reuse the profile (address, Self-ID) — still check it.
- Board link can be a **closed copy** ("We are no longer accepting applications") → open **Current Openings** on the same
  `cid` and take the live `jobId`. The page only renders once its tab is in front (`select_page bringToFront`).
- **Continue** is an invisible-reCAPTCHA `sdf-button`: if nothing happens, reload the job URL, focus `#guestFirstName`
  by script, `type_text` each field with Tab, then Enter.
- The `click` tool fails on most ADP controls ("did not become interactive"): focus inputs by id from a script
  (`PersonalAddress_country`, `…_address_line1`, `…_city`, `…_postalCode`, `question_<n>`, `desiredSalaryId`) and
  `type_text`; radios are `sdf-radio-button#questionYes_<n>` / `#questionNo_<n>` → click the inner shadow `input`;
  State and currency are `sdf-select-simple` → click its shadow trigger, then `.click()` the `sdf-select-item`.
- Country combobox may be empty; choosing it **clears the address**. Then type Address Line 1 (Google Places),
  ArrowDown + Enter on the "…Falls Church, VA, USA" suggestion. SMS opt-in checkbox: focus + Space.
- Resume / attachments: unhide both `input[type=file]` via style, re-snapshot, `upload_file` (resume, then cover letter).
- **Sticky Previous / Finish later / Next bar overlaps fields**: scroll the target into the middle before clicking.
  Near the page bottom a click can land on **Finish later** (drops unsaved answers → My Applications → "Saved for Later"
  → Complete Your Application): open such dropdowns by **focus + Enter**, pick by snapshot uid, Escape before the next.
  Answers are stored only on **Next**.
- Multi-select questions: the menu closes after each pick; **click the combobox with the click tool** before each option
  (a script `click()` doesn't reopen it). Picked = "Remove <option>" buttons.
- Desired salary needs **currency USD** too. Self-attest: checkbox (focus + Space) **and** "Please type your full name".
- Done = "Thank You! We have received your application" or "Application Submitted!". Optional **WOTC** questionnaire → skip.
- Employer careers widget (allstarhealthcaresolutions.com, Lewis #98 2026-11-30) → `recruitment.html?cid=…&ccId=…`. Self-ID
  selects `#vsidGender` / `#vsidEthinicity` (sic) / `#vsidRace`. A tool hang can jump the wizard back to Resume and drop
  unsaved Questions answers → re-check the step after any timeout.

## Zoho Recruit (`*.zohorecruit.com`)
`<tenant>.zohorecruit.com/jobs/Careers/<id>` (VG & Partners via Himalayas 2026-11-16 → "I'm ready to apply"
interstitial → new tab). Job page → **I'm interested** → one-page form, no account (ignore "Easy Apply" sign-in). Panel
did not load; fill by hand: name, email, mobile (+1 preset), street, ZIP/City/State autocomplete comboboxes (type, then
Escape the menu), Country text, LinkedIn; Resume = `upload_file` on the "Resume" Browse block (some tenants hide the
`input[type=file]` — unhide via style). Salary may differ from Himalayas (use Zoho's posted range). **Image CAPTCHA
before Submit Application** → human-only: fill everything else, leave the tab open, ask.
blackfinconsult (2026-11-17): **Skill Set is required** — "Search and add skills", type "Salesforce", click the chip;
most jobs have Next → an "Assessment" step after the CAPTCHA. Job ids + titles are in the careers page's hidden `input`
JSON (`Posting_Title`, `id`); salary only on the job page.
xnrsolutions (2026-11-23, Avash #87): ZIP / City / State comboboxes and Skill Set lose focus with `click`+`type_text` (text goes nowhere) → use `fill` on the inner textbox; Skill Set: `fill` "Salesforce" then scripted mousedown/mouseup/click on the `li` "Salesforce" (chip appears). Required here: name, email, mobile, Country, Skill Set, **LinkedIn**, CAPTCHA. Resume input `rec-form_<id>_file` is hidden → unhide via style, then `upload_file`.
Lewis 2026-11-30 (#29, #40, #52): **custom domains** too (`jobs.simplesolutions.us` = Zoho Recruit; recognise by hidden-`input` JSON / `GenerateCAPTCHA`).
- Location check without the form: `Job_Location` (and country) sit in the page's hidden-input **escaped JSON** — read it first (Exavalu #40 = Canada → skip).
- Cookie banner swallows the first "I'm interested" click → dismiss it, click again. Street / ZIP / City / State required on some tenants.
- Image CAPTCHA (`GenerateCAPTCHA`) on **every** Zoho form → fill the rest, then hold at once (CAPTCHA rule); don't retry.

## SuccessFactors (`career8.successfactors.com`, e.g. NTT DATA `careers-inc.nttdata.com`)
(2026-11-19) Job page **Apply now → Apply Now** → `careers?company=<id>` shows **Create an Account** with a "Please sign
in" link (Sign In dialog). Panel **Autofill** fills the dialog; click the dialog's **Sign In** by script (snapshot uid
goes stale). "Invalid email address or password" = older account → **Forgot your password?** → Outlook "<Co> Password
Reset" (reset `<a>` is in the reading pane) → open in the apply tab → panel Autofill fills both boxes → Submit → back to
the job → Apply Now → sign in.
The application is **one page**, prefilled from the candidate profile — including the **old resume / cover letter**:
replace them (Resume "Edit document", Cover Letter "Delete document" → OK → "Attach a Cover Letter"; each opens
"Upload from Device" = `upload_file` on that button). Yes/No + source dropdowns: click the combobox's sibling `button`,
then mouse events on the `[role=option]` text. Date field takes `fill` "MM/DD/YYYY". Gender may come back empty →
exact value. NTT DATA asks **travel willingness + %** (Avash: Yes, 25 — profile file). **Apply** → next page is blank;
confirm in **View Profile → Jobs Applied (n)** (row "Under Review", today). The panel's run stops at Submit.

## arc.dev (`arc.dev`)
Job board, no adapter; the bot pauses on the listing ("No Next/Submit"). "Apply now" → `/remote-jobs/j/redirect/<id>`
→ employer / original board, or an **arc sign-up wall** (never sign up on a job board; linkedin.com → rule 11, skip).
The page source carries `"requiredCountries":["ES"]` (ISO codes) — pre-check pending arc.dev rows with
`fetch(<listing url>)` from the bot page and Remove rows without `US`. "Remote restrictions apply" hides the country:
read the JD or find the same title on the employer ATS (e.g. `boards-api.greenhouse.io/v1/boards/<co>/jobs`). US + ATS
found → apply there; else Mark skipped with the country. (Nubestic, Komodo Health 2026-11-16/18)

## SkipTheDrive (`skipthedrive.com`)
Aggregator, no adapter. The bot pauses with "Reached Submit (Search)" (reads the site search button as Submit). The
employer link is the **"Apply for this position"** anchor: open that host and continue with its skill. EBizCharge
(→ `ats.rippling.com/ebizcharge`) asks emergency contact, supervisor contact, reason for leaving, 3 references → not in
any profile → Mark skipped "needs references + emergency contact" (user 2026-11-15; same for Lewis 2026-11-19).

## arbeitnow (`arbeitnow.com`, `arbeitnow.co.uk`)
European board behind a Cloudflare "Just a moment…" page (bot: "No application form found"). The URL slug carries the
city (`…-london-220230`); UK / German employers → Mark skipped "non-US (<city>)". (2026-11-19)

## SmartRecruiters (`jobs.smartrecruiters.com/oneclick-ui/...`)
Built In "APPLY" can land on the **oneclick** Easy Apply page. Fields are in shadow DOM (`document.querySelectorAll`
finds nothing) — read/fill them from `take_snapshot` uids. `fill_form` works for name / email / confirm email / phone /
LinkedIn; resume = `upload_file` on the second "Choose a file" button (the first is the autocomplete parser). DATASYS
(2026-11-23, Avash #88): the upload triggered **DataDome** ("You have been blocked", `geo.captcha-delivery.com`) +
"Cannot upload resume" → bot protection = human-only: alert (`Q<n>`), leave the tab, park the row.
2026-12-01 (Avash #10): the bot leaves **Confirm email** and **LinkedIn** empty, may put the **previous row's company** into
"Message to the Hiring Team" (clear or rewrite it for this job), and pushes the resume into the **profile-image** input
("file format not supported") → upload to the resume "Choose a file" instead. **City** only takes a pick from its search
suggestions (type, then click the suggestion).
2026-12-01 (#34): `upload_file` of the resume raised the **DataDome slider** again (`form-summary.js` → `captchaKind:
"datadome"`). The text fields took `fill_form` fine before it; the City combobox times out under the DataDome modal → fill
City before the upload. After the user passes it: close "Cannot upload resume", upload again, tick the consent box
(`noPolicy` in `emptyRequired`), Submit. Company id = `dcr_ci` in the oneclick URL. `form-summary.js` walks the shadow
roots since 2026-12-01 (~1800 on this page), so its `emptyRequired` / `buttons` are usable here.

## iCIMS (`careers-<tenant>.icims.com`)
Job page `/jobs/<id>/<slug>/job`; the form lives in `iframe#icims_content_iframe` (same-origin: read it via
`contentDocument`). Apply = `/jobs/<id>/<slug>/login` → Email + "I accept" → Next. Granicus (2026-11-23, Avash #95):
Next opened an **hCaptcha** challenge (320×400 iframe inside the content iframe) → human-only: `Q<n>`, leave
the tab, park the row. Reyes (#91): iCIMS shows the real location ("US-IL-Rosemont") even when Himalayas says remote.
CTG (2026-11-29, Avash #79, tenant `usjobs-ctg` — prefix varies): **hCaptcha again on email + Next → expect one on every new
iCIMS login; alert the user at once, don't spend calls first.** Jobgether links land on `/jobs/<id>/login` (bot: "No application
form found"). Location without leaving the tab: `fetch('/jobs/<id>/job?in_iframe=1')` → dataLayer `job.location` / `job.company`
("Remote, United States") + the JobPosting "Location:" line. Panel Autofill only ticks the privacy box here; Email needs `fill_form`
(textbox "Email" in the content iframe).
Job page link **"Submit a Referral"** is not the application (bot paused "Reached Submit (Submit a Referral)", ITC Federal #124,
2026-12-01; fixed in bot 3a1eeb8) → use "Apply for this job online". ITC Federal (`careers-itcfederal`): hCaptcha after email + Next too.
2026-12-01 (#4): the bot panel overlaps the "Apply for this job online" link → the click can open the bot's
`profile-editor.html` instead (close it unchanged) → go straight to `/jobs/<id>/<slug>/login`. Tenant job search:
`/jobs/search?ss=1&searchKeyword=<word>`. An expired hCaptcha hides again (page back to "Next"; `form-summary.js` →
`captcha: false, captchaIdle: "hcaptcha"`) and fires again on Next. The short path `/jobs/<id>/job?in_iframe=1` fails on
`careers-itcfederal` (use the full slug path). A passed hCaptcha is lost when its tab is closed (2026-12-02, #4): reopen
the login step, enter the email, leave **Next** to the user.

## JazzHR on a custom domain (2026-11-29, Productiv #11: jobs.productiv.team)
Recognise by `resumator-*` ids (no applytojob.com host). Resume upload: the "Attach resume" link opens no chooser →
unhide the parent chain of `#resumator-resume-value` by script, snapshot, `upload_file` on button "Resume*", dispatch change.
Required = "*" in the label only (inputs have required=false). Yes/No pairs `resumator-checkbox-<qid>-1|2` differ per form —
read each label. The form can end in a reCAPTCHA v2 "Human Check" → user (`Q<n>`).

## Gusto (jobs.gusto.com) — 2026-11-29 (Sertus #35)
Indeed "Apply on company site" → indeed.com/onboarding?…continue=thirdpartysignin → jobs.gusto.com/postings/<slug>; form at
`<posting>/applicants/new`. One page, no login, no CAPTCHA; plain `job_applicant[...]` names; file inputs take upload_file.
Long answers are `<input>` (answers_attributes[n][text]) — native setter + input/change. Success: `/applicants` "Your application was submitted".
Indeed may list the employer as "Company" (placeholder) — the Gusto page names the real one.
SimplyHired rows for Gusto postings: SimplyHired "Apply Now" (`/out?r=…`) opens an Indeed sign-in modal → skip it and find the
`jobs.gusto.com/postings/...` URL via a web search (DuckDuckGo html; e.g. gofractional.com listings carry it). Gusto radio/checkbox
groups start with a hidden input of the same name → select `input[type=radio|checkbox]` explicitly. Text answers have no maxlength.
Fastest Gusto route: the company board `jobs.gusto.com/boards/<company-slug-uuid>` ("Careers at <Company>" on any posting) lists
every opening (Sertus: …/boards/sertus-solutions-llc-6f3b344d-4e0e-4319-a318-6f012cd40232). `site:jobs.gusto.com` searches find nothing.
fill_form handles Gusto radios / checkboxes / long inputs.

## Oracle HCM candidate experience (*.fa.*.oraclecloud.com) — 2026-11-29 (Alithya #42)
Panel Autofill passes the email/terms step; OTP from "<Co> Careers" "Confirm your identity" (type into box 1 → fills all 6).
Returning candidate: "Use Profile from <date>" vs "Upload Resume" → upload the row's resume to "Import your profile from resume"
→ quick fixes (Address, Degree) → "You're all set". **Re-check every reused section** (click its name → /apply/section/N):
the old profile had "relative/friend employed here = Yes" pre-checked → "Not Applicable". Checkboxes ignore the click tool →
click the label by script. Steps 1–4 aren't clickable (Back/Next). Cover letter: upload in section 1. Veteran: "Not a Protected
Veteran". Done = my-profile "Thank you for your job application." + the job under My Applications with today's "Applied on".
2026-12-01 (Alithya #49, Cherokee Federal #51): buttons are uppercase (NEXT / SUBMIT), matched fine. **Next ignored the click
tool because the Brightstar panel covered it** (elementFromPoint = panel) → JS `.click()` on `button[aria-label=Next]`, or
collapse the panel. Bot ≥ 6b302bd folds the panel to its tab after each run and keeps it folded after code verify.
Leave **"Use SMS for communication"** unticked (a phone OTP can't be read). "You already applied for this job" after the
OTP → Mark skipped (already applied).
Gallagher (2026-11-29, #44, tenant `usjobs-ajg`): the jobs.ajg.com (Jibe) "Send message" stop is the **talent-community form,
not an application** — never send it; the posting's Apply goes to `usjobs-ajg.icims.com/jobs/<id>/login`. "I accept"
(`#accept_gdpr` in the content iframe) needs a DOM `.click()`. Invisible hCaptcha after Next (iframe hidden at top -9999,
Next disappears) → CAPTCHA, alert the user at once. Third iCIMS hCaptcha of the day (CTG, TISTA, Gallagher).
**CTG + Gallagher iCIMS = hCaptcha every time** (Lewis #80 CTG, #46 Gallagher, 2026-11-30, same as Avash) → fill email +
"I accept", hold the row at once (`Q<n>`), leave the tab; no further calls.
BerryDunn (`careers-berrydunn`, 2026-12-05, Avash #19 + Lewis #9): same hCaptcha on email Next. `form-summary.js` now returns
`captchaLikely: true` for an idle hCaptcha on an iCIMS `/login` page (the expired challenge hides at top -9999, so `captcha` reads false) → treat as CAPTCHA.

## PageUp People (`secure.dc*.pageuppeople.com/apply/<tenant>/...`) — 2026-11-29 (Mutual of Omaha #75, Avash)
Indeed external → viewjob "Apply on company site" goes to `/onboarding?...&continue=` → open the decoded `continue`
(`/thirdpartysignin?jk=…`) instead; it redirects to the employer page, whose "Apply Now" overlay links the gateway URL.
Begin Application page has TWO Next buttons: the first = **current-employee SSO** (Okta, myaccount.mutualofomaha.com) —
the panel's Autofill hit it; fill email + privacy checkbox yourself and click the second Next. Login = "Login with emailed
one-time code" (Outlook "N is your one-time code", noreply@login.pageuppeople.com) — no password. Profile data persists
per tenant (personal details, education, employer 1). Pages = checkForm.asp, radios/checkboxes by id + `.click()`;
custom selects = `<id>-edit` combobox, options `[role=option]` id `<q>-<VALUE>-ID` (mousedown+click). Submit button =
`button.btn-submitApplication` (a breadcrumb toggle has the same text). Done = submitConfirm.asp "Your application has been
submitted." It then offers an optional SolveTalent questionnaire (personality test) — the person's own, not Claude's.
Mutual of Omaha emails a "Next Step: Online Questionnaire" later (two-day window); mention it in the result.
- **That mail = the same SolveTalent assessment** (2026-12-01). Candidate site: mutualofomaha.com/careers "Sign In" →
  `/apply/<tenant>/aw/applicationForm/default.asp` → email + **Login** (not the SSO Next) → "Login with emailed one-time
  code" (never the LinkedIn / Google login) → `home.asp` lists the applications with their status and "You have been
  requested to undertake an online assessment … Go to online test" → `onlineTesting/beginTest.asp` "Begin Questionnaire":
  provider SolveTalent, about 10 minutes, **one sitting, no restart**; the Yes radio is preselected, Submit starts it.
  Never press Submit there: the answers are the person's own self-descriptions → `Q<n>` (row, tab URL, due time), leave
  the tab open on that page.

## Paycom (paycomonline.net/v4/ats) — 2026-11-29, Waterford.org #88 via Built In
- Guest pre-form = "Getting You Started" modal (Legal First/Last Name, Email, Confirm Email, phone +1, SMS opt-in)
  → "Continue To Application" fires an **hCaptcha** challenge → user (CAPTCHA rule). If the challenge expires or
  closes, the modal clears every field.
- The modal inputs sit inside an `aria-hidden="true"` wrapper: take_snapshot doesn't list them and the bot panel only
  sees the SMS radios. Ids: `#firstName`, `#lastName`, `#email`, `#confirmEmail`, `#candidate-primary-phone-field`;
  SMS radios `name="candidate-primary-phone-message-opt-in-field"`. Workaround: focus via JS, then type_text.
- Lewis #91 (2026-11-30): same guest pop-up (SMS → "N" unless the profile says Yes) → hCaptcha again → hold at once.
- 2026-12-01 (#10): the privacy step's Agree (`#confirmPrivacyPolicy`) stays disabled until the policy text is scrolled
  to the bottom. The **Sign In** modal carries hCaptcha too. No Autofill panel on `/v4/ats/web.php/portal/…` → fill by
  hand from the profile. A posted salary range → answer its lowest value (standard answers).
- 2026-12-02 (#10): the privacy checkbox is `#CheckboxOuterID-confirmPrivacyPolicy` (role=checkbox); a click opens a
  "Privacy Policy" dialog → set its scroll container's `scrollTop = scrollHeight` (+ a `scroll` event), snapshot, click
  **Agree** with the click tool → `aria-checked="true"`. SMS radios take a script click. A passed hCaptcha is lost when
  its tab is closed: reopen the posting in the person's profile, Apply, refill the modal, stop before "Continue To
  Application" and hand the CAPTCHA back to the user.

## Symfa (symfa.com/jobs/*) — 2026-11-29, #132 via SimplyHired
- Angular form, inputs have placeholders but no labels → bot fills only email + resume; First/Last name, Country,
  LinkedIn, "Preferred way of communication" stay empty and SEND is disabled until filled.
- Country dropdown takes fill_form with the flag text "🇺🇸 United States". Consent checkbox is 0x0: focus() it, then
  press_key Space (its label text links to /cookies). Confirmation: /thank-you. Posting says only "REMOTE"; US office
  Boca Raton FL.
- Lewis #133 (2026-11-30): some posts have a single fullName field + "communicationWay"; consent can also be ticked by
  clicking its label by script. Done = /thank-you "Your request has been submitted successfully".

## ADP MyJobs (myjobs.adp.com/<tenant>/cx/job-details?reqId=…) — 2026-11-29, Inspira #137
- Avash is signed in to MyJobs (name at the top). The form lives on `recruiting.adp.com/srccar/public/nghome.guid?…
  &cx=continue_application&myjobs=true` ("Career Site - Self Service"), not workforcenow.
- Remote check: "Work Location Type: Home Based" + a "Remote Eligibility" state list (search that text).
- Inspira: Avash applied 9/24/2026 (Salesforce Software Engineer II), rejected 11/9 → skip Inspira rows. Mail sender
  "Inspira Financial Trust, LLC Career Opportunities" → search Outlook for "Inspira".
- Bot "Mark skipped": the reason prompt opens at once, so the click can report "did not become interactive" — answer
  with handle_dialog (accept + promptText); it is saved.
- Career-center wizard (2026-12-01, req 26-1710, continued on the user's word): sign-in = mail link →
  `myjobs.adp.com/<tenant>/auth` → mailbox address + 6-digit passcode mail (no password, no CAPTCHA); open the wizard
  from the "1" badge on Application Status. Dojo pages, **no Autofill panel**: fill by hand. Step 6 "Preliminary
  Questions" shows one question at a time; the next appears ~3 s after a radio click. Radios are `#uniqName_22_<n>`
  (ids skip); Next = `div.appGo.center` (two in the DOM, `offsetParent` null until the question list is complete).
  Stay away from "Remove me from consideration". Questions seen: worked in Financial Services / FinTech, "terminated
  from employment or asked to resign" → profile file; not there → `Q<n>`, tab left open.
- Redo after a lost tab (2026-12-02): after the passcode sign-in the tab lands on `myjobs.adp.com/<tenant>/cx` with no
  Application Status badge → search the req, open the job, click the **Applied** button in the detail panel = the
  `continue_application` URL at the saved step. "Applied" on MyJobs is **not** a confirmation (an unsubmitted draft
  shows it too). Step-6 answers are saved only on Next: a closed tab or a timeout wipes them. All question rows are in
  the DOM from the start (`div.questionRow#question_row_<id>`, hidden = `display:none`, required ones hold `.required`)
  → read the whole list in one script **before** answering, so every unknown goes into one `Q<n>`. Radio ids change per
  load → match by label text inside the row. An optional checkbox question still gates the next one (tick + untick
  reveals it). Textareas `dijit_form_SimpleTextarea_<n>`: focus by script, `type_text` + Tab. Also asked there: a
  conflict-of-interest block (outside employment or volunteering, personal relationships, financial interest, board
  seats) and a final "I certify …" Yes → profile file, else `Q<n>`.
- Step 6 → submit (2026-12-02, confirmed "Thank you! We have all the information we need at this time for your submittal to
  Req <id>"): radios have no `label[for]` (option text = the nearest ancestor holding exactly one radio); `input.click()` by
  script checks one and reveals the next row after 1–3 s → set a whole block in one script that waits for each row. The
  optional disclosure textarea gates the "I certify" row: focus it by script + Tab (empty) reveals it; that radio needs a
  real `click` (uid from a snapshot). **Next** = `div.appGo.center` (`data-dojo-attach-point="thePagerSingleGo"`), an empty
  div missing from the a11y snapshot → click it by script; it shows only once every visible required row is answered.
  Step 7 "Documents" is the last step before submit: `button "SELECT FILES"` takes `upload_file` (the row's own
  `*_Resume.pdf`, not the stored "Existing resume"; no cover-letter slot); Next there **submits, no review page**. Steps
  8–12 in the header (Application Form, Offer Letter, EEO, Background Check, Additional Disclosures) are later-stage.
- After `close_page` the MCP's selected page can fall to another profile's bot window → pass `pageId` on every call.
- `scripts/cdp/adp-wfn-questions.js` is for workforcenow.adp.com only and **clicks** radios + Next: not a question
  lister, never run it on this wizard.

## Labur career portal (labur.com/material/views/labur/bullhorn/) — 2026-11-29, #139
- Bullhorn OSCP portal is broken: `<main>` stays empty, console `[$injector:modulerr] … CareerPortal … vcRecaptcha is
  not available`; no-cache reload doesn't help → skip "portal broken". Don't call Bullhorn APIs from the page.
- Lewis #141 (2026-11-30): row links to the LABUR bullhorn **list page** → blank again → skip at once.
- Other Bullhorn OSCP plugin links (hire-agency.com `/wp-content/plugins/bullhorn-oscp…`, #187) → **403**; check the site's
  career page once for the title, else skip "broken Bullhorn link".

## Turnberry Solutions (turnberrysolutions.com/careers/salesforce/<id>/) — 2026-11-29, #140 via Jobright
- One-page Gravity Forms form (`gform_3`), Submit → `/careers/open-positions/application-submission-confirmation/`
  ("Thank you … Qualified candidates will be contacted by a recruiter"). No cover-letter field. Location line under the
  title (e.g. "New Brunswick, Remote").
- Bot gaps (before bot d3a82ae / de907e2): Name sub-inputs labelled only "First" / "Last" stayed empty; the masked phone
  ate the +1 → a garbled number (type the 10 digits only); race radio and "How did you hear" (Other) left empty
  — set Asian / Other by hand. Gender / veteran (No = not a protected veteran) / disability / auth / sponsorship OK.
- Hidden conditional fields (Graduation Date, GPA, Location Preference …) are Crew-only; `form-summary.js` may list
  them, ignore them while hidden.
- Lewis #142 (2026-11-30): Gender / Race radios (`input_6` / `input_8`) left empty by autofill → set by hand. The
  confirmation redirect is **slow**: wait a few seconds and recheck before assuming Submit failed.

## Breezy HR (`<company>.breezy.hr/p/<id>/apply`)

- A failed Submit shows nothing on the page (no error, no redirect). Check `list_network_requests` for
  `POST app.breezy.hr/api/apply/<id>`: **409 "Conflict"** = this email already has an application for the position
  (e.g. via ZipRecruiter 1-Click Apply, which may leave no Outlook mail) → treat as already applied, Mark skipped
  "already applied (Breezy 409)". Seen: Proper Expression #138, 2026-11-29.
- Long custom screeners (HubSpot / Salesforce ratings etc.) — answers in the profile file.
- Some forms have one **Full Name** field (`cname`) the bot leaves empty → type first + last (Gaggle #128, Lewis 2026-11-30).
- Done = "Application Submitted" (Cloudpointe #148 via Built In). Years-of-X screeners only from the profile — never guess.

## RippleHire (`<company>.ripplehire.com/candidate/?token=…#apply/job/<id>`)

- The row's link may be only the portal token → the bot lands on another job (LTM #184 opened 908256 instead of
  908775). Check the job title / id before filling.
- Flow: "I Agree" consent → Phone + Email step → Continue → full form. The panel says "No application form" on the
  first two steps and doesn't fill phone / email.
- State / Country are server-search dropdowns: click the search box, type ("Virginia", "United"), click the result;
  `fill` doesn't trigger the search. Native selects take `fill`.
- Bot Autofill gaps: Zipcode, Ethnicity, VEVRAA, Disability (left "No Selection" but counted as Filled), consent
  checkboxes, Yes/No radios — check them by hand.
- LTM 2026-11-29: POST /candidate/candjobapply → HTTP 500 every try ("Unable to accept your application … Error ID")
  — server side; row On hold, tab left open.

## Manatal (`<company>.careers-page.com`) — 2026-11-30, Lewis #16 / #28 / #30 via Himalayas
- One-page form, no account; panel Autofill fills it all. The terms checkbox enables **Apply**. Bot pauses "Automatic
  submission not allowed" → finish by hand.
- Done = heading swaps to "Thank you for your application!" at the same `/apply` URL — confirm-check reads too early;
  wait and re-read.
- `/jobs` list 404s → find the posting with a Google `site:<company>.careers-page.com` search.
- 2026-12-01 (#88): the form sits in a **shadow root** (`document.forms.length` 0) → `form-summary.js` and
  `confirm-check.js` see nothing, also on the thank-you page; confirm from a snapshot file (`heading "Thank you for
  your application!"`). Apply now reloads the same `/apply` URL: a script waiting across the click dies ("Execution
  context was destroyed") → read again after the navigation.
- Panel leaves the SMS consent box unchecked (→ the profile's SMS value) and its Terms tick may not register (Apply now
  stays disabled) → one real click on that checkbox.

## AppOne / Paychex (`*.appone.com`, End.asp) — 2026-11-30, NewEdge #85 via SimplyHired
- Account wall: register on the www2 page (panel only loads there; password by panel Autofill). Username field is
  8–18 chars, no `@` → panel puts the full email there; type a compliant username from the email local part.
- Flow: Bio → EEO → screeners → Resume → DocumentUpload (cover) → Education (Edit → Save each, real click) →
  Military / Skills / Cert "Continue Profile" → AdditionalInfo → Disclaimer → Finalize → Finish.
- Upload modal = `upload_file` + **Import**. Done = End.asp "Thank You" (confirm-check matches).

## isolvedhire (`*.isolvedhire.com`) — 2026-12-02, Coleson #23
- The city in the title is misleading: remote is limited to residents of a **state list** in the body → check the
  person's state first.
- Sign-in: phone step → "Use email instead" → 6-digit code from the person's Outlook → contact dialog (communication
  policy dropdown + privacy checkbox).
- Pages: Instructions → Resume → Voluntary Disclosure (CC-305) → Source → Submit. On Source `#next` does nothing (bot:
  "Reached the step limit") → use the left-nav **"Submit Application"** link. Done = "Application Complete"
  (`thanks.php`).
- Indeed rows can carry isolved / Refer.io screeners (email opt-in, Today's Date, Full Name) → site-indeed 2026-12-03.

## ClearCompany (`<co>.clearcompany.com/careers/jobs/<id>/apply`) — 2026-12-02, Slipstream IT #24
- The form sits in **two nested shadow roots** → bot says "No application form found" and leaves required fields (e.g.
  education text) empty; `form-summary.js` sees nothing. 3 pages, Continue on each.
- Check Outlook for "Application Received" first (pre-sheet applications).

## Humana (`careers.humana.com`, Phenom) — 2026-12-02, #146
- "Eligible Locations" under Work Style **Remote** = remote only from those metros (e.g. TX / DC / KY / TN) → person
  outside them → skip.
- Bot may report "Reached Submit (send)" on the job page with no form open — false status. Humana's older applications
  ran on Workday: search Outlook for the company before applying.
