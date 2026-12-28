# Changelog

All notable changes to Photo Studio. The format follows [Keep a Changelog](https://keepachangelog.com/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- **A clearer main window.** The top bar now has **Home**, **New gallery**, **Check for updates** (it says
  what it found), a sun/moon button for dark or light, and **Settings** with a proper cog and its name.
  The spend figure and the notifications bell are gone from it (spending is still in Settings → Spending).
- **How Photo Studio works**: until the first gallery, Home shows the three steps (add photos, choose how
  images are made, make a gallery) in the space on the right, with what each one means: what the free AI
  on this PC needs (an NVIDIA card, a 50 GB download, a few hours to learn your face) against online
  engines (a few cents a photo, your own API key). The step you're on is highlighted, with its button.
- **Right-click a gallery** on Home (or its ⋯ button) to open, rename (in place) or delete it. Deleting
  says what goes with it and offers Undo.
- **Empty trash** (Settings → Storage & backup): one button removes everything deleted, for good. Deleted
  things still clear themselves after 30 days.

### Fixed
- **How many photos** in New gallery can be cleared and any number from 1 to 50 typed; left empty, it goes
  back to what the prompt asks for.

### Changed
- **New gallery is a page in the window**, not a pop-up: the prompt on the left, name, engine and style on
  the right, Make images at the top. Styles are short buttons (their description shows on hover).
- **Settings is a page in the window**, with five sections: Engines, Virtual model, API keys, Spending,
  Storage & backup. Feedback lessons, Error reports, Likeness instruction, Trash, Appearance and Updates are
  no longer there (feedback still shapes later photos, error reports still upload, the likeness instruction
  stays the default; theme and updates are in the top bar).
- Deleting a gallery is "Delete gallery" everywhere, with Undo, instead of a pointer to the trash.

- **One folder for everything** (Settings → Storage & backup). Everything Photo Studio keeps now stays in
  the "Photo Studio Data" folder next to Photo Studio.exe, the free AI included. The card lists anything
  older versions left elsewhere on the PC (the free AI's folder in `%LOCALAPPDATA%\PSAI-…`, uv's download
  cache, a `python3.12.exe` link in `.local\bin` and a registry entry for the AI's Python, old temporary
  folders, files of versions before the single exe), with sizes. **Bring everything into this folder**
  restarts Photo Studio and moves it all in before anything starts (a rename on the same drive, so it's
  quick); caches, links and temporary files are removed, nothing of yours is deleted. The AI's Python is
  pointed at its new place and its launchers are made again.
- **Check everything**: every photo and image the library lists is on disk, every model file of the free AI
  is there and whole (each `.safetensors` file read against its own header), its Python starts and loads
  its libraries, and each virtual model's file is whole. Anything missing says what to do about it.
- **Turn on long paths**: when Photo Studio's folder is deep (such as Downloads\Photo Studio), the free AI's
  longest paths can pass Windows' 259-character limit. One click turns on Windows' long paths (Windows asks
  for permission once). Without them, the AI moves only if all its files fit, checked before anything moves.

### Changed
- The free AI's tools keep their caches and temporary files in its own folder (uv, pip, PyTorch, Triton,
  CUDA, temporary files), and uv no longer puts a Python link in your user folder or the registry. Photo
  Studio's own temporary files and crash reports stay in its folder too, and are cleared at each start.

### Fixed
- **Photos of a man came out with a woman's body and clothes.** Nothing told the image AI whether you're a
  man or a woman: your virtual model was learned mostly from face photos, and the planned descriptions
  said "the person", so the planner chose crop tops and leggings and the image AI drew women's bodies.

### Added
- **Man or woman, for every photo.** The AI on this PC reads it from a few of your photos by itself (once,
  before anything is planned), or you choose it in Settings → Virtual model ("You are: From the photos /
  A man / A woman"). Every photo then says so right after who it is ("…of zxq, a man. He is a man, with a
  man's build, men's clothes and a man's way of standing and moving."), and the planner writes you as
  "the man", in men's clothes.
- **"Only me in the photos" tick box** in New gallery and Update gallery. Ticked, every photo asks for you
  alone in a quiet, deserted spot (said near the start of the prompt and again near the end), the planner is
  told the same, and anything it adds about other people (a class, onlookers) is taken out. It starts
  ticked unless your prompt mentions other people (friends, a class, a crowd); untick it for those.

### Fixed
- **Crowds of you in the background.** Photos planned by the AI call you "the person", and the check for
  other people counted "person" (and "palms together") as someone else, so every planned photo was sent
  the line about strangers around you, which invited a crowd with your face. Neither counts any more.
- **"2 photos of me doing yoga" had nothing to picture.** "Me doing yoga" was too short to be kept; with
  "me" in it, it now is.

### Added
- **Right-click to copy and paste.** Photo Studio's window had no right-click menu at all. It now has Cut,
  Copy, Paste and Select all in text boxes (such as your prompt), Copy for selected text, spelling
  suggestions for a misspelt word, and Copy image and Copy link address.
- **An AI plans each photo before it's made**, the way a chat assistant does: "6 photographs of me, each one
  in a different yoga posture" becomes six full descriptions, each with a named pose described in plain body
  terms, the whole body in the frame, a place, light and clothes. Photos made on this PC are planned by the
  AI on this PC (the photo-reading model that's already downloaded: no download, no internet). Photos made
  online are planned by Gemini with your Gemini key; only the prompt's text is sent, never a photo. The
  gallery says "Planning each photo with …" while it plans, and the photos wait for it. If it can't plan
  (no Gemini key, or it fails), each photo keeps its simple description, the photos are made anyway, the
  gallery says so, and an error report is written. Galleries made from a numbered list aren't planned.

### Fixed
- **"6 photographs of me…" made one photo.** Only "photos", "images", "pictures" and a few more were
  understood as a number of photos; "photographs", "selfies" and "snaps" are now too.
- **Grids of you instead of one photo.** Every photo was sent "One single photograph, not a collage, grid or
  set of panels…". The image AI on this PC can't follow "not", so it read that as asking for a collage and a
  grid, and from v1.4.160 (where that line moved to the top) every photo came back as a grid. Prompts now
  say only what we want ("A single candid photograph of one moment, with this person alone in it"). The same
  goes for the real-photo line, the feedback corrections, the per-photo looks, the "no person" line and the
  default gallery prompt: no words for what we don't want.
- **Save and remake all photos didn't use the new way of reading your prompt.** Without a change to the
  prompt, remaking kept each photo's old description, so the yoga gallery was sent "each one in a different
  yoga posture" again, with no pose for each photo. Remaking every photo now always reads the prompt again,
  and a photo whose description still talks about the whole set gets its own share (and pose) when it's
  next made.
- **Poses show the whole body.** Each pose line now asks for the whole body in the frame, head to feet; the
  yoga photos had all come back head-and-shoulders.

### Added
- **Progress and time left for every image being made.** A photo being made says "Making with … · 40%" and
  about how long is left, with a filling bar; the first image after a break on this PC says it's loading the
  AI first. Photos waiting their turn say how many are ahead and about when they'll be ready, and the gallery
  says when all of them should be ready ("all ready in about 6 min"). Times come from how long your recent
  images took on the same engine, so they get better as you use it; a slow one says it's taking longer than
  usual.

### Fixed
- **"Each one in a different yoga posture" makes six different photos, not grids.** Words about the whole set
  ("each one", "a different yoga posture") were sent to every image, so the AI drew the set: a grid of you
  in one picture, or the same pose six times. Now each photo is sent its own share: "Me in a yoga posture"
  plus its own pose (tree pose, warrior II, downward dog…). "Various poses" works the same way with everyday
  poses. The gallery is named "Me in different yoga postures".
- **Nobody else in the photo unless you ask.** If your prompt doesn't mention other people, each photo now
  asks for nobody else in it, which stops the free AI on this PC filling the background with more of you.
  The one-photo instruction now comes before your words, where it carries more weight.
- **When the image AI on this PC crashes, it's restarted for the next try.** A crashed image AI could hang on
  with nothing listening, so every retry failed the same way ("connection refused"). It's now stopped and
  started fresh. The photo says it crashed, with the reason from its log instead of a line of the crash dump,
  and "Tried 3 times" once it has given up. The report includes the end of the image AI's log.
- **The style under your prompt shows its name** ("Mediterranean olive and stone", not "mediterranean").
- **Gallery names make sense.** A gallery made from a prompt is named after the picture, not the request:
  "Give me 7 photos of me in a sunlit olive grove…" is called "Me in a sunlit olive grove…", where before
  it was cut off at "Give me 7 photos of me in". A long one ends where a phrase ends, never on "in", "of"
  or "the".
- **The gallery shows your whole prompt.** On a gallery made from a prompt, the line under the name is now
  **Your prompt**, as you wrote it (a long one folds to three lines with **Show all**), with its style
  underneath. Before, it showed only the style as the "Gallery prompt", which looked as if the rest had been
  cut out. (The separate "Your original prompt, as you wrote it" fold is gone: this is it.)
- **One photo, with you in it once.** Every new photo of you now also asks for a single photograph (not a
  collage, grid or series) with you in it exactly once, and for anyone else in it to be a stranger with a
  clearly different face. Before, a prompt like "me in different yoga poses" could come back as several of
  you in one image, and the virtual model could put your face on people in the background. Shown in
  "Prompt used" as "One photo, you in it once". Remake a gallery's photos to get the new version.
- **Images made on this PC no longer fail with "fetch failed".** Two causes: Photo Studio gave up waiting
  for an image after 5 minutes (loading the model on a busy card can take longer), and photo tagging or
  learning could stop the image AI while it was still making images. Now it waits as long as an image
  takes, and tagging and learning wait until no images are waiting or being made on this PC (and images
  wait while tagging runs). If one still fails, it's tried again by itself twice (it's free); the photo
  shows "Trying again by itself". If it fails a third time, the photo says why in plain words, taken from
  the image AI's log (for example "The graphics card ran out of memory…"), and an error report is saved.

### Changed
- **Updates are checked as soon as Photo Studio starts** (then every hour), and a newer version downloads
  and installs itself straight away unless images are being made. If the PC isn't online yet, or the new
  version is still being built, it looks again five minutes later.
- **Setting up error reports takes one link.** Settings → Error reports opens GitHub's token page already
  filled in (name, no expiry, Contents: read and write); you pick the repository, generate, paste and save.
  Reports saved before then are uploaded too.
- **"6 photos of me…" makes 6 photos.** New gallery reads how many photos your prompt asks for (in
  figures or words: "6 photos", "six images") and fills in How many photos with it; you can still change
  it. Each photo is sent the picture without the count ("Me in different yoga poses…"), so an engine
  doesn't try to fit six into one image. The button just says **Make images**.
- **No cost windows for free photos.** With the free engine on this PC (or anything else that costs
  nothing), Make missing photos, Replace and Remake all photos just start, with a short note, instead of
  showing an estimate to confirm. Buttons no longer show "≈ $0.00". Anything that costs money still shows
  the estimate first.
- **Change a prompt, remake the photos.** On a gallery, **Edit** next to the gallery prompt now opens
  **Update gallery**, where saving can remake every photo from the new prompt (the old editor said changes
  only affected new versions). Update gallery also has the style suggestions. For one photo, once it has an
  image the button is **Remake this photo**: it uses the description as it is now and the new image takes
  the current one's place when it's ready, instead of adding another version.
- **Updates install themselves.** Once a new version is downloaded and ready, Photo Studio updates and
  restarts by itself, as soon as no images are being made (it looks again every minute). A virtual model
  being built carries on from its last save. The header button says it's waiting for images; you can
  still press it to try now.
- **Photos are used as soon as you add them.** No more checking each one, and no Approved, In use or To
  check labels on your photos: every photo you add is used for making images, and you delete the ones you
  don't want. Deleting a photo that a gallery used now just works (those photos pick others next time),
  instead of asking you to change the gallery first. Getting started is three steps instead of four.
  Photos you turned down before stay unused, marked Not used, until you delete them or choose Use it
  again. There's no longer a limit of 16 photos in use.

### Fixed
- **Gallery covers show the photos you kept.** Taking a photo out of a gallery left it on the gallery's
  cover on the main screen. The cover is now the gallery as it is: each photo still in it (its newest
  version), in the gallery's order.
- **One time left while your virtual model builds, and the right one.** The card showed two estimates. The
  top one averaged over everything since learning first started, including time it was stopped, so after
  a resume it said hours instead of minutes. Now there's one line, with the trainer's own estimate from its
  current speed. The card also says "Learning" once the steps are counting, not "Reading your photos".
- **Remove from this PC shows the real size.** On Windows the free AI's folder is reached through a
  shortcut (a junction) to where it really is, and only the shortcut was measured (a few hundred KB). It
  now measures the real folder, counting each file once.
- **A new gallery no longer picks up an old prompt.** New gallery used to reopen the last prompt you
  hadn't finished, filled in as if you'd just written it, so a gallery could be made from old text. It
  now always opens empty. If you left one unfinished, it's shown above the box with **Carry on with it**
  or **Discard**, and typing something new replaces it.

### Added
- **Update a whole gallery.** A gallery now has **Update gallery**. Change its prompt (say, a different
  haircut) and press **Save and remake all photos**: after the estimate, every photo is made again from the
  new prompt, and each new image takes the old one's place when it's ready (the old ones go to the trash).
  For a gallery made from a prompt, the numbered items are its photos: each keeps its place, new items are
  added and removed ones taken out, and the style you chose is kept.
- **Choose a gallery's reference photos.** The **Reference photos** tab in Update gallery shows every photo
  of you the gallery is made from, ticked, with how many of its photos use each. Untick one and it's never
  sent for that gallery again; its photos that used it get another of your approved photos instead. Other
  galleries still use it.
- **Past prompts in New gallery.** Every prompt a gallery was made from is kept (newest first, once each,
  with its style). **Past prompts** above the box lists them; pick one to use it again, or remove it with
  ×. The prompts of galleries you've already made are there from the start.
- **Fold the reference photos away.** The arrow on the line between reference photos and galleries hides
  the reference photos into a thin strip so the galleries get the whole width; click the strip to bring
  them back. Photo Studio remembers which you chose.
- **Learning saves itself whenever Photo Studio closes or updates.** Quit, restart or update at any time
  while your virtual model is building: learning saves exactly where it got to, then stops, and carries on
  from that step when Photo Studio starts again. Nothing is redone. **Stop learning** saves first too.
- **One main screen: reference photos on the left, galleries on the right.** Photo Studio opens straight
  onto your **Reference photos** (what was "My photos") beside your galleries, each with its latest images,
  how many are made and what's waiting for review. Click a gallery to open it. There's no menu to move
  between places any more: **New gallery** and **Settings** are top right.
- **The virtual model lives in Settings.** **Settings → Virtual model** sets up the free image AI, builds
  your virtual model and shows how it's going; **Settings → Feedback lessons** lists what your feedback
  taught. While a model is building, a small "Building virtual model" chip sits at the top.
- **Free up disk space: remove the free image AI from this PC.** **Settings → Virtual model → Remove from
  this PC** deletes the image AI and its downloads (tens of GB), showing how much it uses first. Your
  virtual model itself is small and kept unless you tick "Also delete my virtual model". Set it up again
  any time.
- **Errors are reported automatically, so they get fixed without copying and pasting.** Whenever
  something fails (learning, setup, a download, tagging, making an image, an update, the server), Photo
  Studio writes a short report with the last lines of the log. Keys and your Windows user name are taken
  out; no photos or images are ever sent. With a GitHub token saved in **Settings → Error reports**, each
  report is uploaded to the `error-reports` branch of the project's repository, where it's picked up and
  analysed. The same error is sent once every 6 hours at most, and never more than 25 a day. You can pause
  it or remove the token any time, and see each report and whether it went.
- **Say what's wrong with a photo, and it isn't made again.** Open any photo (or zoom in) and press
  **What's wrong?** Pick quick reasons ("Doesn't look like me", "Too young", "Skin too smooth", "Hands",
  "Looks fake or AI"…) and, if you like, write a note ("my beard is greyer than that"). **Save and
  replace** makes a new version with that fixed. Either way it becomes a lesson: every later photo of you
  is told to avoid that mistake. See the lessons, and switch any off, under **People → Lessons from your
  feedback**. The prompt shown with each image marks the parts that came from your feedback.
- **A tour of every screen.** [docs/TOUR.md](docs/TOUR.md) walks through every screen with a line on each.
- **Better placeholder people.** The free test engines and the screenshots now draw an illustrated person
  in different settings (golden hour, a beach, a studio, a garden, a loft, a city at dusk, a yoga studio)
  instead of grey shapes, and each engine gives its own take when you compare them.
- **Photos are tagged automatically.** Once the free image AI is set up, its vision model looks at each
  approved photo and tags it: head-and-shoulders, waist-up or full-body, which way you face, smiling or
  neutral, indoors or outdoors. No more tagging by hand for learning. A tag you set yourself is never
  replaced. It runs on this PC, free, a few seconds a photo, and new photos are tagged as you approve them.

### Changed
- **A simpler New gallery.** One large window (80% of the screen, the rest blurred): say what photos you
  want, name it, choose what makes them and how many, and optionally pick a style suggestion. **Made
  with** lists only what's ready to use: your virtual model once it's built, online engines with a key,
  and the free websites. "Shot by shot" is gone; shots can still be added and edited inside a gallery.

### Fixed
- **Learning can't stop on a download any more.** A learning run tried to fetch the 12.3 GB image model
  from the internet again, instead of using the copy already downloaded, and failed when the connection
  dropped. Offline mode is now switched on inside AI Toolkit itself, so learning only ever uses what's on
  this PC. If it ever tries the internet anyway, it says so in plain words and what to do.

### Fixed
- **Learning starts without the internet.** With the internet switched off for learning, it stopped at
  once: "We couldn't connect to huggingface.co". The library that reads the image model's text could
  only find its files by asking the internet, even though they were downloaded at setup. Learning now
  reads them straight from the downloaded folders.
- **Removing a failed learning attempt is clearly just that.** A failed or stopped attempt now has
  **Remove from list**, which takes away only that entry. Your photos, the download for learning and
  other models stay.

### Changed
- **"My likeness" is now "My virtual model", and it says one clear thing.** It shows whether your virtual
  model is ready, being built, or didn't finish. If it didn't finish, it says how far it got with two
  buttons, **Resume** and **Start over**, instead of a list of error messages (those go to the error
  reports). Earlier versions are folded away. It only appears in the top bar once the free AI on this PC
  is set up, since it's optional. Old failed attempts already on your PC are cleared.
- **Old failed learning attempts clear themselves.** Pressing **Learn** again, or a model finishing,
  removes the earlier failed and stopped entries from **Personal models**. The latest failure stays until
  then so **Continue learning** can pick up from where it stopped. Each failure was already sent as an
  error report.
- **Your photos are the likeness, nothing else.** Photo Studio no longer writes a description of you
  ("man, late 40s, short beard…") into prompts, and the face-and-body profile, with **Write it from the
  photos**, is gone from the People page. Images are made from your approved photos (or your personal
  model) alone, plus any lessons from your feedback.
- **No All images in the side bar.** Each gallery is where its images live: open it to browse, replace,
  delete or download them. Deleting a gallery now puts its images in the trash too, unless you switch that
  off.
- **No more approve or reject: every image is kept.** Images go straight into the gallery and All images
  as soon as they're made. Open any photo and press **Replace** to make a new one that takes its place
  when it's ready, or **Delete** to put it in the trash (Undo right away, or restore it from Settings →
  Trash for 30 days). Images still waiting for review are kept automatically when you next start Photo
  Studio. "Approved images" is now "All images", and the Review link is gone from the side bar.

### Changed
- **Learning is now two steps: Download, then Learn.** People → Learn your face and body has a
  **Download (12.3 GB)** button: start it while the internet is good. It carries on by itself after a
  dropped connection, a pause or a restart, from where it got to, and checks the file when it's done.
  Learning then runs for hours with no internet at all, so a flaky connection can no longer break it (the
  "CAS Client Error … xethub" failure). Learn and Continue learning wait until the download is done.
- **Copy buttons for errors and details.** Failed learning, learning details, the download and setup each
  have a Copy button that puts the error and recent output on the clipboard, ready to paste for help.

### Fixed
- **Learning still failed with "No such file or directory" in a deep folder** (v1.4.65's fix wasn't
  enough). The download library AI Toolkit uses follows the short shortcut back to the long folder. The
  free AI's folder now lives somewhere short itself (`%LOCALAPPDATA%\PSAI-…`, moved there in an instant at
  start, with `Photo Studio Data\local-ai` leading to it). Checked on Windows with AI Toolkit's own
  download code. The learning that failed starts again by itself.

### Changed
- **One Photo Studio window from double-click to studio.** The grey Windows "Photo Studio: getting ready"
  box is gone. While a new version unpacks, Photo Studio's own dark start-up window shows it as the first
  step, and the app's start-up window carries on the same list. The start-up window now uses the app's
  colours.
- **Engines fold away.** Settings → Engines is one tidy list: each engine is a row with its name, model,
  key status and on/off switch. Click a row to open its settings.

### Fixed
- **Learning could sit on "Waiting to start" for good.** If Photo Studio's background helper (the worker,
  which runs learning and makes images) stopped, nothing started it again until Photo Studio was restarted.
  It now restarts by itself within seconds.

### Added
- **Detailed learning progress.** The card says exactly what's happening: what it's waiting for (setup,
  another model, a retry), downloads with size, speed and time left, steps done with time left, a note if
  it has been quiet for a while, and **Show details** for the last lines of output. Setup shows download
  details too.

### Changed
- **Updates happen quietly inside Photo Studio.** A new version now downloads and unpacks itself in the
  background while you work. When the update button turns green, clicking it is just a quick restart; the
  "Photo Studio: getting ready" window no longer appears after an update. (The update to this version
  still shows it once.)

### Added
- **A simpler, colour-coded interface.** Statuses are coloured everywhere: amber needs you (to review,
  to check), green approved, blue being made, red didn't work, violet waiting on a website. Each image in a
  gallery wears its status, and a click does the obvious thing (review a new image, look at a finished
  one, describe an empty one). Each gallery shows one clear next step (**Review 5 new images**, **Make 3
  missing photos**) with everything else under **⋯**. The sidebar is a short list with coloured counts and
  a **Review new images** shortcut; the header keeps only what you need. Plain words throughout: **My
  photos**, **Approved images**, **Describe this photo**, **Made with**, **Shape**, **Make this photo**. The
  photo editor shows the essentials first and folds the rest under **More options**. Backgrounds stay
  neutral grey so the screen never tints how your skin looks.
- **Learning your face keeps going by itself.** If Photo Studio closes or restarts, learning carries on
  from its last save at the next start without you pressing anything, and skips straight back to learning
  if your photos were already read. If a run fails, it tries again by itself (after a minute, up to three
  times) before it stops and asks. Only **Stop learning** stops it. Setup and describing carry on after a
  restart in the same way.
- **The prompt you wrote is kept, and the prompt used shows which words are yours.** A gallery made from a
  prompt keeps it exactly as you wrote it (**Your original prompt, as you wrote it** on the gallery page).
  Each image's details now show the prompt used part by part: your gallery prompt and your shot's prompt,
  marked as yours, and what Photo Studio added around them (how to use your photos, your likeness, the
  shot's look, real-photo cues), marked as added. The exact text sent is still there as one block.
- **One clear "Update available" button.** When there's a new version, a coloured button at the top says
  so; it turns green once the new version is downloaded, and one click installs it and restarts. **What's
  new** beside it lists the changes in every version since yours. Updates no longer add notifications (the
  old ones are cleared).
- **Less AI-looking galleries: every shot gets its own look.** Light, camera, colour, expression and
  clothes are chosen per shot so a gallery's images stop sharing the same warm glow, half-smile and shirt.
  Shots also lead with different ones of your photos, and every prompt asks for real-photo imperfections
  (unflattering light, pores, stray hairs, creases, imperfect focus, noise). Existing shots get a look the
  next time they're made. **Shuffle the look** on a shot picks another.
- **Make images for free on a website with your own account.** New engines for ChatGPT (your plan),
  Google Gemini, Google AI Studio, Microsoft Copilot, Grok, Meta AI, or any other website. **Make it on the
  website** gets the prompt and photos ready to copy, opens the website (in the app, in a window that
  remembers your sign-in), and waits. Bring the image back by clicking the website's Download button in that
  window, by right-click → **Use this image in Photo Studio**, by pasting (Ctrl+V) or by dropping the file.
  It becomes the shot's next version at $0. Photo Studio never controls the website itself.
- **A Saved Photos folder next to Photo Studio.exe.** Every photo you upload is copied into `Saved
  Photos\Uploaded`, and every image Photo Studio creates into `Saved Photos\Created\<gallery>`, named after
  its shot (`Office portrait v2.png`), automatically and within a few seconds. Photos and images you already
  have are copied on the first start. Photo Studio never changes or deletes anything there. Tray icon →
  **Open Saved Photos**.
- **Write the face-and-body profile from your photos, with one button.** In People, **Write it from the
  photos** describes you from up to six approved photos (hair, build, age and so on) with your Google key
  (free on Google's free tier) or OpenAI key (about 1¢, in Spend, within your monthly cap). Nothing runs
  until you press it. It fills in only empty fields, so anything you typed stays. The form itself is
  tucked away under **Change it yourself (optional)**: images are made from your photos either way.
- **Its own window.** Photo Studio.exe now opens the studio in an app window instead of your browser. It
  remembers its size and place, has a dark title bar, and opening Photo Studio again brings it to the
  front. Closing it keeps Photo Studio running in the tray (as closing the browser tab did); quit from the
  tray icon. The browser still works: tray icon → **Open in your browser**, or `http://localhost:8080`.
  It is the same page in both, so they never differ. Links to other sites open in your normal browser.

- **Always says what to do next.** A card at the top of Core photos walks through getting started (add
  photos, check them, choose how images are made, make a gallery) with one button for each step, and
  afterwards appears whenever new photos need checking.
- **Check your photos, one at a time.** A full-screen check asks one question per photo ("Is this a good,
  recent photo of you?") with Yes and No (keys Y and N), optional framing tags, and a summary at the end.
  "Awaiting review" is now "Not checked yet".

### Changed
- **A shot's look gives way to your prompt.** Where your gallery or shot prompt already says the light,
  camera angle, colour, expression or clothes, the shot's look leaves that part out, so the text sent never
  contradicts you. The shot editor shows which parts are left to your prompt.
- **"Make 8 photos of me doing yoga on a beach" keeps the picture.** Only the count is left out as an
  instruction; before, the whole sentence was dropped.
- **One file: Photo Studio.exe.** Download one exe, put it in a folder of its own and double-click it.
  Your photos, database and settings go in a **Photo Studio Data** folder next to it (keep the two
  together). The first start of each version takes about a minute while it unpacks itself; after that it
  starts straight away. It warns before using a OneDrive-synced folder, Downloads or the Desktop.
  - **Coming from an earlier version**: **Settings → Updates → Update and restart** turns the old Photo
    Studio folder into just Photo Studio.exe, and the first start moves everything from
    `%LOCALAPPDATA%\Photo Studio` next to it (instant on the same drive). Learned models keep working.
  - Updates now replace Photo Studio.exe (no PowerShell any more). The one-line install downloads the exe
    and tidies up an old Photo Studio folder.
- **No more choosing a primary photo.** Saying yes to a photo now also makes it available for making
  images (up to 16 per person), and every portrait shot picks its own reference photos when it's made, so
  a gallery never stops to ask for one. Photos approved before this update are switched on automatically.
  Choosing them by hand is still there (shot → **Choose them myself**). Saying no to a photo a shot uses
  now takes it out of that shot instead of refusing.
- **Starting up shows what it's doing.** The start-up window lists each step (database, Photo Studio,
  image worker, browser) with a tick when done, a spinner and timer on the current one, and a progress bar.
  After 40 seconds it explains that the first start after an update can be slow; after 2 minutes it offers
  **Open log folder**. Every start writes `logs\startup.log` with how long each step took. The database
  connection now gives up after 30 seconds instead of waiting forever.

### Fixed
- **Learning failed with "No such file or directory" when Photo Studio was in a deep folder** (such as
  `Downloads\Photo Studio`). The download of a model went past Windows' 259-character path limit. The
  free AI is now reached through a short junction in `%LOCALAPPDATA%` (`PSAI-…`, nothing is moved), and
  learning that failed this way starts again by itself.
- **Starting is about 90 seconds quicker.** Photo Studio waited for the database launcher's output to
  close, which on Windows only happened when a 90-second timeout ran out, so every start sat on "Starting
  the database". It now carries on as soon as the database is up.

## [1.4.0] - 2026-12-02

From this version on, every change merged into `main` is published automatically as v1.4.*N*, and Photo
Studio installs it itself.

### Added
- **Updates itself.** Photo Studio checks GitHub for a newer version every hour and when you press **Check
  for updates** (Settings → Updates), downloads it in the background, and shows **Update ready** at the top.
  **Update and restart** swaps the app folder in place and reopens the page on the new version; quitting from
  the tray installs a downloaded update too. Nothing installs while images are being made or a face is being
  learned. The tray menu has **Check for updates…**. Photos, galleries and settings are never touched.
- **Every merge to main is a release.** The Windows build numbers it major.minor.*build* and publishes it with
  the ZIP and the merged pull request's title as release notes. No more publishing releases by hand.
- **Settings is a pop-up** over the page you were on (80% of the window, the page blurred behind it). Escape,
  the close button or a click outside returns to that page.
- **Try anyway on cards under 16 GB.** Free on this PC no longer refuses an NVIDIA card with less graphics
  memory: it explains the risk and offers *Try anyway (low-memory mode)*. In that mode AI Toolkit keeps the
  model's layers in the PC's normal memory and moves each to the graphics card only while it's used (layer
  offloading), and learning uses smaller photos (512–768 px). Much slower, and it may still run out of memory.

### Changed
- The install line now works in Command Prompt as well as PowerShell:
  `powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/granterogers/photo-studio/main/install.ps1 | iex"`.

## [1.3.0] - 2026-12-02

### Added
- **One line to download and start it** in PowerShell:
  `irm https://raw.githubusercontent.com/granterogers/photo-studio/main/install.ps1 | iex`. It puts a
  Photo Studio folder where you run it, with no shortcuts; run it again to update.
- **New gallery from a prompt.** Paste one prompt: a numbered list becomes one photo per item (name, tall,
  wide or square, and "no people" read from each item); otherwise choose how many photos. Lines meant for a
  chat assistant ("one at a time", "wait for next") are left out, and shown. The photos start straight away
  on the free engine; a paid engine shows the estimate first.
- **View photos**: browse a gallery one photo at a time with arrows, the keyboard or a swipe, and Keep,
  download or change each one.

### Changed
- Framing is read correctly for lying down, swimming, climbing, torso and over-the-shoulder shots.
- Publishing a release on GitHub attaches the Windows ZIP to it automatically.


## [1.2.0] - 2026-12-02

### Added
- **Learn your face and body, free, on this PC.** Settings → Free on this PC sets up AI Toolkit and the
  Z-Image Turbo model (about 50 GB, once) on a PC with a 16 GB NVIDIA card. People → Learn turns your
  approved photos into a personal model in a few hours; stop and continue at any time.
- **Personal model on this PC (free)**: a new engine that makes images with your personal model. No charge
  per image and no photos sent anywhere.
- **People & likeness**: a face-and-body profile (gender, age, height, build, face, eyes, hair, facial hair,
  skin, posture, features) that goes into every prompt for every engine. **Draft it from the photos** fills
  it in using a vision model on the PC.
- **More than one person**, each with their own Core photos, profile and personal model.
- **Choose photos for me**: reference photos matched to the shot's framing and spread across angles. New
  shots start with them. Shots have a **Framing** setting (or work it out from the prompt).
- Photo tags **Head and shoulders**, **Waist up** and **Full body**.

### Changed
- Switching a shot to an engine that doesn't offer its quality now uses that engine's default quality.


## [1.1.0] - 2026-12-02

### Changed
- **Nothing to install.** Photo Studio is a folder: unzip it and double-click `Photo Studio.exe`. The
  database, server and generation worker run in the background, and the studio opens in your browser.
- **No sign-in.** No account, password or authenticator. Photo Studio only answers on your own PC, and
  refuses other host names and requests from other websites.
- **Runs only when you open it.** A tray icon by the clock opens the page, opens your images folder,
  restores an export, shows logs and quits cleanly.
- README, documentation and repository layout reorganised: engines in `docs/ENGINES.md`, decisions in
  `docs/DECISIONS.md`, plus contributing, security and changelog files.

### Added
- **Restore from an export…** in the tray menu, so moving to a new PC needs no command line.
- Windows build on every push: GitHub Actions builds the folder, starts it twice on a clean Windows
  machine, and checks that nothing is left running.

### Removed
- Sign-in (password and authenticator app), Settings → Security, the Docker/server deployment and the
  Supabase/Railway deployment.

### Fixed
- First start on Windows: Postgres's setup now creates its own database folder (it drops administrator
  rights and couldn't take over a folder the app had made).
- A damaged or non-ZIP export file now gives a plain error instead of a technical one.

## 1.0.0 - 2026-12-01

First complete version (not published as a release).

### Added
- Core photos: upload (JPEG, PNG, HEIC, kept byte for byte), tags, approval and up to 16 active references.
- Galleries with a gallery prompt, style suggestions, templates and shots: new scene, edit a real photo
  (protected area restored and verified pixel for pixel) and no person.
- Engines: OpenAI GPT Image 2.6, Nano Banana Pro and 2.1, FLUX 3 Image and FLUX.2 [max], Seedream 5 Pro,
  with per-engine model IDs, quality, concurrency, pricing and prompt adapters; a personal-model (LoRA)
  slot.
- Compare engines (two to five at once) and the Likeness Loupe: matched face scale, synchronized zoom,
  flip, keyboard and swipe review, reject reasons.
- Finished library with byte-identical downloads, ZIPs and links; workspace export and restore.
- Spending estimates, a server-enforced monthly cap, a per-engine scorecard, and "Status unknown" handling
  that never resends a paid request automatically.

[Unreleased]: https://github.com/granterogers/photo-studio/compare/v1.4.0...HEAD
[1.4.0]: https://github.com/granterogers/photo-studio/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/granterogers/photo-studio/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/granterogers/photo-studio/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/granterogers/photo-studio/releases/tag/v1.1.0
