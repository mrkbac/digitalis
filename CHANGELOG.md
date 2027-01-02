# Changelog

Highlights from Digitalis, a fork of Lichtblick. Dates follow when changes reached the `licht` branch, in Europe/Berlin time.

## 2027-01-02

- **Pause this panel** keeps one panel at its moment while the others play on, to compare then and now. It shows **Paused at** with the time and a dashed frame; click it to catch up. [#1214](https://github.com/mrkbac/digitalis/pull/1214)
- Indicator rules can keep a clip of the seconds before and after an alert while connected to a robot (**Keep clip**, saved in **Live recordings**), and on a phone or in a narrow window, rules that alert keep running behind another panel, up to a second late. [#1212](https://github.com/mrkbac/digitalis/pull/1212) [#1221](https://github.com/mrkbac/digitalis/pull/1221)
- Click an image or single-topic panel, and the seek bar turns thin where that topic has no messages, so dropouts are visible at once (MCAP and bag recordings). [#1210](https://github.com/mrkbac/digitalis/pull/1210)
- 3D: radar point clouds can show each point's speed as arrows (**Speed arrows**), orange moving away and blue coming closer. [#1209](https://github.com/mrkbac/digitalis/pull/1209)

## 2027-01-01

- Press Ctrl+G (Cmd+G) to go to a time, such as `1:30` or `+5s`, or to where a condition becomes true, such as `/battery.percentage < 20`. The search reads the whole recording, also what isn't loaded yet. [#1211](https://github.com/mrkbac/digitalis/pull/1211)
- Message paths read Foxglove's FoxQL expressions with the same results: functions as `.abs()` or `abs(/a.x)`, lists, text functions, `diff`, `cumsum` and more, and list functions such as `.max()` without brackets. The older spellings keep working, but some paths now give FoxQL's result: comparisons check the type (`{enabled==1}` no longer matches `true`, use `==true`), `{not error==1}` no longer keeps elements without `error`, and calculations across list items that lack a field keep each value with its item. [#1202](https://github.com/mrkbac/digitalis/pull/1202) [#1206](https://github.com/mrkbac/digitalis/pull/1206) [#1205](https://github.com/mrkbac/digitalis/pull/1205)
- Plot breaks the line where a topic stopped sending instead of drawing across the gap (**Break at dropouts**, on by default), and one series can be scaled and shifted by hand with **Scale and shift** in the legend. [#1207](https://github.com/mrkbac/digitalis/pull/1207) [#1213](https://github.com/mrkbac/digitalis/pull/1213)
- **Pause playback** on an Indicator rule stops at the message that made it match, and alerts no longer miss short peaks between screen updates. [#1208](https://github.com/mrkbac/digitalis/pull/1208)
- Big point clouds in 3D stay dense while the camera moves instead of getting lighter. [#1190](https://github.com/mrkbac/digitalis/pull/1190)
- `.@in("map")` works in every message path, not only in 3D filters: a position or pose is converted to another frame at its message's time, for example `/odom.pose.pose.@in("map").position.x` in Plot, Gauge, Table or Raw Messages. [#1201](https://github.com/mrkbac/digitalis/pull/1201)

## 2026-12-31

- Point clouds can have **Computed fields**, such as `@norm; height = z.@add(1.8)`, which work in **Color by**, the **Filter** and the hover popup. Filters and computed fields use the same operators as message paths, whole-scan values such as `t - t.@min`, and `@in("frame")` for coordinates in any frame, for example `{@in("base_link").@norm>2}` to hide everything within 2 m of the robot. [#1174](https://github.com/mrkbac/digitalis/pull/1174) [#1198](https://github.com/mrkbac/digitalis/pull/1198) [#1194](https://github.com/mrkbac/digitalis/pull/1194)
- The 3D panel filters and colors points on the GPU: a changed filter, color map or value range applies to all older scans of a decay time at once, and with a decay time the automatic range of a value field now covers the whole cloud instead of each scan. [#1171](https://github.com/mrkbac/digitalis/pull/1171) [#1197](https://github.com/mrkbac/digitalis/pull/1197) [#1193](https://github.com/mrkbac/digitalis/pull/1193)
- Long decay times draw much faster by skipping points out of view and, above 10 million points in view (3 million on phones), drawing only as many as the screen can show. One topic can keep up to 100 million decayed points with a raised "Max points (M)" (about 4 GB); the default stays at 10 million. [#1185](https://github.com/mrkbac/digitalis/pull/1185) [#1186](https://github.com/mrkbac/digitalis/pull/1186)
- Number and color settings of every panel accept variables, and number settings also take formulas such as `$decay / 2 + 1`; `$d = 20` creates a variable and links the field in one step. The **Variables** list shows one compact row per variable, with drag-to-change numbers, switches and color pickers. [#1191](https://github.com/mrkbac/digitalis/pull/1191) [#1189](https://github.com/mrkbac/digitalis/pull/1189)
- Each panel's settings come back as you left them, with unfolded rows, filters and scroll position, when you switch panels or sidebar pages. [#1188](https://github.com/mrkbac/digitalis/pull/1188)
- Catalogs can list a recording split into several files, such as a ROS 2 bag, as one recording on one timeline. When one of several opened files can't be read, the others open with an alert. [#1166](https://github.com/mrkbac/digitalis/pull/1166)
- The installed app opens `web+digitalis://` links (`web+lichtblick://` keeps working), and opening a recording from a link or VS Code shows the whole app at once. On phones the seek bar preview closes when the finger lifts. [#1200](https://github.com/mrkbac/digitalis/pull/1200) [#1192](https://github.com/mrkbac/digitalis/pull/1192) [#1187](https://github.com/mrkbac/digitalis/pull/1187)
- Point clouds work in message paths: `/cloud.points[:]{intensity>10}{z<2}.z` reads the matching points in Plot, Gauge and other panels, and the 3D panel's new **Filter** setting takes the same filters, such as `{@norm<20}` or `{z<$ceiling}` with a Variable Slider. [#1167](https://github.com/mrkbac/digitalis/pull/1167)
- The Inspect tool in 3D: the hover popup sits beside the cursor and out of the way, every visible point of older decayed scans can be inspected, only visible objects are hit, grid cells show their own values, whole text labels react, and poses, camera infos and robot links say what they are. [#1159](https://github.com/mrkbac/digitalis/pull/1159) [#1163](https://github.com/mrkbac/digitalis/pull/1163) [#1170](https://github.com/mrkbac/digitalis/pull/1170)
- Robot models stand the way RViz shows them by default: STL, OBJ and COLLADA files are Z-up and glTF files Y-up. Models in saved and imported layouts stay as they are. [#1161](https://github.com/mrkbac/digitalis/pull/1161)
- **Adjust frames** in 3D gets steadier handles, redo with Ctrl+Shift+Z, and typing works in its fields. Frame settings have their own **Frames** section, color map menus show each map's colors, and **Inspect objects** opens the topic's settings directly. [#1149](https://github.com/mrkbac/digitalis/pull/1149) [#1177](https://github.com/mrkbac/digitalis/pull/1177) [#1162](https://github.com/mrkbac/digitalis/pull/1162) [#1152](https://github.com/mrkbac/digitalis/pull/1152) [#1154](https://github.com/mrkbac/digitalis/pull/1154) [#1155](https://github.com/mrkbac/digitalis/pull/1155)
- Decayed point clouds and laser scans keep their older scans through most seeks and are thinned only past 65,535 scans or the point limit instead of past 1,000 scans. Previewing a topic no longer makes the open 3D view reload its cloud. [#1175](https://github.com/mrkbac/digitalis/pull/1175) [#1179](https://github.com/mrkbac/digitalis/pull/1179) [#1158](https://github.com/mrkbac/digitalis/pull/1158)
- Pointing at `/tf` or `/tf_static` in the Topics list previews the Transform Tree with that topic's frames highlighted, and the Transform Tree is complete right away when opened while paused. [#1157](https://github.com/mrkbac/digitalis/pull/1157)
- The performance graph in the top bar (Settings > Advanced) opens a card with frame rate, memory and per-panel render stats for 3D and Image, replacing their old "Render stats" box. [#1160](https://github.com/mrkbac/digitalis/pull/1160)
- Catalogs: search finds moments by what the cameras show when the catalog server offers it, a catalog with 30,000 recordings shows its first cards after about 5 s instead of 26 s (desktop Chromium), new recordings appear while a server is still indexing, and the list no longer jumps when picture results arrive. [#1148](https://github.com/mrkbac/digitalis/pull/1148) [#1150](https://github.com/mrkbac/digitalis/pull/1150) [#1180](https://github.com/mrkbac/digitalis/pull/1180)
- Fixes: layouts with tabs no longer crash some Chromium-based browsers; the Open screen stays open while a recording loads or a live robot restarts; on phones a recording opened from the catalog stays in the address; tall seek bar previews fit the window; Teleop values and sticks stay in place; and tapped menu items that open a field keep it open in Firefox. [#1156](https://github.com/mrkbac/digitalis/pull/1156) [#1169](https://github.com/mrkbac/digitalis/pull/1169) [#1178](https://github.com/mrkbac/digitalis/pull/1178) [#1172](https://github.com/mrkbac/digitalis/pull/1172) [#1153](https://github.com/mrkbac/digitalis/pull/1153) [#1164](https://github.com/mrkbac/digitalis/pull/1164) [#1165](https://github.com/mrkbac/digitalis/pull/1165)

## 2026-12-30

- **Adjust frames** in the 3D panel moves and rotates a frame by dragging arrows and rings in the scene, so a wrong sensor mounting can be corrected by eye, with a mouse or a finger. [#1143](https://github.com/mrkbac/digitalis/pull/1143)
- A window left open across an update gets it and reloads by itself instead of showing "Loading chunk … failed", and keeps the layout, recording and time. The start page shows that it is still loading and runs an early click once ready. [#1146](https://github.com/mrkbac/digitalis/pull/1146) [#1145](https://github.com/mrkbac/digitalis/pull/1145)
- VS Code extension: a live robot in a remote (SSH) window switches to WebTransport by itself when the bridge offers it and is directly reachable. Served catalogs can list preview clips in a shorter form, so large catalogs load faster. [#1144](https://github.com/mrkbac/digitalis/pull/1144) [#1147](https://github.com/mrkbac/digitalis/pull/1147)
- Playback fixes: a panel added while a recording plays shows the current state at once, also for topics sent only once such as a map; pausing at 10x or faster shows the messages at the playhead; and stepping right after a seek no longer jumps back. [#1140](https://github.com/mrkbac/digitalis/pull/1140)
- Unsaved changes to a shared layout are kept when someone else saved it first (a message says so) or deleted it. With the same user script open in two panels, saving in one keeps the unsaved edits in the other. [#1137](https://github.com/mrkbac/digitalis/pull/1137) [#1135](https://github.com/mrkbac/digitalis/pull/1135)
- Plot statistics stay exact in long live sessions instead of being calculated from thinned points after 40,000 samples per series, and histograms reflect every sample. [#1139](https://github.com/mrkbac/digitalis/pull/1139)
- Fixes: big-endian ROS depth images show the right distances in 3D, MCAP files without a statistics record export their messages, and a damaged live recording is never deleted as empty. [#1136](https://github.com/mrkbac/digitalis/pull/1136) [#1141](https://github.com/mrkbac/digitalis/pull/1141) [#1138](https://github.com/mrkbac/digitalis/pull/1138)

## 2026-12-29

- Point at a topic in the Topics list to peek at it in the panel that fits it, next to the list, and pin it to add it to the layout. Topics that panels read are marked, rows are more compact with rates and counts in a fixed place, and topics sent only once show how old their last message is instead of an orange "0.00 Hz". [#1101](https://github.com/mrkbac/digitalis/pull/1101) [#1105](https://github.com/mrkbac/digitalis/pull/1105) [#1099](https://github.com/mrkbac/digitalis/pull/1099) [#1098](https://github.com/mrkbac/digitalis/pull/1098) [#1100](https://github.com/mrkbac/digitalis/pull/1100)
- With several MCAP files open, choose which files a topic is read from, for example corrected static transforms from a second file. A file with only static transforms no longer stretches the timeline. [#1096](https://github.com/mrkbac/digitalis/pull/1096)
- Topics open in the panel that fits them: compressed point clouds and odometry in 3D, GPS fixes and GeoJSON in Map, diagnostics in Diagnostics – Summary. [#1106](https://github.com/mrkbac/digitalis/pull/1106)
- Seeking in large recordings is much faster: in a 6 GB MCAP file with 114,000 chunks, the latest message of 100 topics is found in 2 ms instead of 350 ms, and in a large `.bag` (30,000 chunks, 300 topics) in 0.13 s instead of 7.6 s. Plot, State Transitions, Map and Log load long histories about 40% faster (10 series, 1.8 million messages: 27 s instead of 45 s). [#1093](https://github.com/mrkbac/digitalis/pull/1093)
- Transform Tree stays smooth with thousands of frames (longest pause 0.07 s instead of 1.3 s with 2,000 frames) and gets a name filter; Topic Health needs a third of the time with 3,000 topics. [#1094](https://github.com/mrkbac/digitalis/pull/1094)
- Layouts made in Foxglove keep many more settings when imported: Plot line styles, time windows and second Y axis, State Transitions, Gauge and Map settings, panel titles, and 3D and Image settings including map layers. Plot series and reference lines can be solid, dashed or dotted, and Plot and State Transitions can place messages by publish time. [#1059](https://github.com/mrkbac/digitalis/pull/1059) [#1067](https://github.com/mrkbac/digitalis/pull/1067)
- The User Scripts panel has a new editor that works on phones and tablets, with VS Code's shortcuts, completion and error marks as before. One row above the code replaces the sidebar, and formatting uses TypeScript's own formatter. [#1130](https://github.com/mrkbac/digitalis/pull/1130) [#1132](https://github.com/mrkbac/digitalis/pull/1132) [#1128](https://github.com/mrkbac/digitalis/pull/1128)
- The installed app: the start page offers to install it after you have opened something, links open in the running app, its icon has shortcuts (**Connect to robot**, **Open file**, **Last recording**) and shows a dot on Windows and Mac while a live connection is lost, and on Android recordings can be shared to it. [#1108](https://github.com/mrkbac/digitalis/pull/1108) [#1114](https://github.com/mrkbac/digitalis/pull/1114) [#1111](https://github.com/mrkbac/digitalis/pull/1111) [#1112](https://github.com/mrkbac/digitalis/pull/1112) [#1115](https://github.com/mrkbac/digitalis/pull/1115) [#1116](https://github.com/mrkbac/digitalis/pull/1116)
- The start page shows almost at once, gives most of a phone's screen to the recordings list, and a ring in the top bar shows a new version's download progress. [#1127](https://github.com/mrkbac/digitalis/pull/1127) [#1126](https://github.com/mrkbac/digitalis/pull/1126) [#1117](https://github.com/mrkbac/digitalis/pull/1117) [#1109](https://github.com/mrkbac/digitalis/pull/1109)
- New font for words, IBM Plex Sans, which needs about 6% less room; the logo is drawn the same everywhere. **Settings > Extensions** is one simple list with full names and descriptions. [#1125](https://github.com/mrkbac/digitalis/pull/1125) [#1118](https://github.com/mrkbac/digitalis/pull/1118) [#1129](https://github.com/mrkbac/digitalis/pull/1129)
- Smaller downloads: fonts 150 KB instead of 640 KB, about 250 KB less when opening an MCAP file, 2 MB less for Tailscale, and about 140 KB less for small updates. Camera images and point clouds arrive faster through the browser extension (version 1.5.0, Chrome 148 or newer). [#1119](https://github.com/mrkbac/digitalis/pull/1119) [#1121](https://github.com/mrkbac/digitalis/pull/1121) [#1120](https://github.com/mrkbac/digitalis/pull/1120) [#1124](https://github.com/mrkbac/digitalis/pull/1124) [#1131](https://github.com/mrkbac/digitalis/pull/1131)
- VS Code extension: log in to get your layouts and settings (needs a server update that may not be live yet; until then the login page reports an invalid request), open robots on a Tailscale or Headscale network, and open web links in the browser. It takes 15 MB of disk instead of 36 MB. [#1090](https://github.com/mrkbac/digitalis/pull/1090) [#1092](https://github.com/mrkbac/digitalis/pull/1092) [#1110](https://github.com/mrkbac/digitalis/pull/1110)
- Live recordings closed with the app get their summary and preview back, and recordings with video topics have previews too. [#1113](https://github.com/mrkbac/digitalis/pull/1113)
- Fixes: Tailscale and Headscale sign in from Safari; paused video frames that decode late show instead of black; MCAP messages always read in time order and split `.db3` recordings play in order; Draco-compressed models and 3D Tiles load again; Raw Messages is listed once; and link previews describe the site. [#1066](https://github.com/mrkbac/digitalis/pull/1066) [#1083](https://github.com/mrkbac/digitalis/pull/1083) [#1080](https://github.com/mrkbac/digitalis/pull/1080) [#1133](https://github.com/mrkbac/digitalis/pull/1133) [#1123](https://github.com/mrkbac/digitalis/pull/1123) [#1088](https://github.com/mrkbac/digitalis/pull/1088)
- Path inputs suggest fixes for mistyped topics, fields, modifiers, enum values and variables ("Did you mean **.velocity**?"), and offer one-step fixes for common slips such as `&&`, `===`, missing spaces or `abs(/a.x)`. Filters with an unknown enum value or unquoted text, which could never match, are marked red. [#1086](https://github.com/mrkbac/digitalis/pull/1086)
- The VS Code extension can connect to live robots (foxglove_bridge or rosbridge, also over SSH, containers and WSL), has a side panel with saved robots and the folder's recordings, opens several recordings side by side, and lets VS Code's own shortcuts through. [#1085](https://github.com/mrkbac/digitalis/pull/1085) [#1076](https://github.com/mrkbac/digitalis/pull/1076)
- ROS 2 bags (`.db3`) and CSV/TSV tables open from a URL, not only from disk, and in VS Code. [#1091](https://github.com/mrkbac/digitalis/pull/1091)
- **Extensions…** shows whether the browser extension for `ws://` robots and `http://` files is installed and working, and warns when two copies are installed. [#1077](https://github.com/mrkbac/digitalis/pull/1077)
- Damaged MCAP files lose less data: a wrong byte in the message index or a broken metadata record no longer hides messages or stops the file from opening, and export stops with an error instead of saving damaged parts as intact. Reading a few topics from recordings with many small messages takes less work. [#1052](https://github.com/mrkbac/digitalis/pull/1052) [#1033](https://github.com/mrkbac/digitalis/pull/1033)
- Cloudini point clouds written with version 1.6's new lidar model can be opened. [#1054](https://github.com/mrkbac/digitalis/pull/1054)
- Fixes: 3D shows int16/int32 grids in all their colors and padded point clouds without stray points, and one broken message or grid no longer hides other topics or freezes the panel; Map opens GeoJSON with some broken features; times too large for a date show "(invalid time)"; Plot keeps drawing with a huge rolling window; a link's layout keeps its edits after a reload. [#1079](https://github.com/mrkbac/digitalis/pull/1079) [#1081](https://github.com/mrkbac/digitalis/pull/1081) [#1078](https://github.com/mrkbac/digitalis/pull/1078) [#1045](https://github.com/mrkbac/digitalis/pull/1045)

## 2026-12-28

- The whole app has a new, calmer look: panels, menus and dialogs share the same colors, icons, spacing and button places in light and dark, and orange marks only the current time, the main action and the selection. [#982](https://github.com/mrkbac/digitalis/pull/982)
- The app starts and plays faster. Replacing the old component library cut script time while playing by about a third on a desktop and a fifth on a phone, and the first download by 9%. Startup then loads 19% less JavaScript (2,884 KB to 2,348 KB), and message decoders load only when a recording needs them. [#1007](https://github.com/mrkbac/digitalis/pull/1007) [#1029](https://github.com/mrkbac/digitalis/pull/1029) [#998](https://github.com/mrkbac/digitalis/pull/998)
- Recordings and live connections open with panels that fit them while the built-in Default layout is untouched: scans, maps and markers in 3D, the cameras, a map for GPS, and plots of the most telling values. When your own layout shows nothing of the data, a message offers an overview. [#1022](https://github.com/mrkbac/digitalis/pull/1022) [#1060](https://github.com/mrkbac/digitalis/pull/1060)
- The 3D panel looks calmer by default: intensity colors use the whole color map, new Viridis, Plasma and Gray color maps, depth shading on dense clouds, a gray grid that fades out, and thin gray frame lines with names that don't overlap. [#1019](https://github.com/mrkbac/digitalis/pull/1019)
- The command palette (Cmd/Ctrl+K) finds actions that were only in menus and buttons: app actions and settings, the current panel's toolbar and More menu, playback, layouts, sidebar tabs and windows. [#989](https://github.com/mrkbac/digitalis/pull/989)
- An experimental VS Code extension opens `.mcap` and `.bag` recordings in an editor tab with the whole app, offline and over Remote - SSH. [#1056](https://github.com/mrkbac/digitalis/pull/1056)
- A `ws://` address switches to WebTransport by itself when the bridge offers it, so large topics no longer hold up small ones, and WebTransport links fall back to the bridge's WebSocket when UDP is blocked or the link's certificate is old. [#1071](https://github.com/mrkbac/digitalis/pull/1071) [#1073](https://github.com/mrkbac/digitalis/pull/1073)
- Sites that embed Digitalis can send their own live data, show fitting panels without a layout, set their own keys and compare several MCAP files. [#1055](https://github.com/mrkbac/digitalis/pull/1055) [#1061](https://github.com/mrkbac/digitalis/pull/1061)
- Live connections need much less computing power, most of all with panel settings open and on phones. Seeking in 3D costs about half the drawing work, and point clouds stay smoother while dragging the seek bar. Raw camera images decode faster, for example a 1920x1080 NV12 frame in 14 ms instead of 27 ms (Chromium). [#993](https://github.com/mrkbac/digitalis/pull/993) [#1002](https://github.com/mrkbac/digitalis/pull/1002) [#1021](https://github.com/mrkbac/digitalis/pull/1021) [#1043](https://github.com/mrkbac/digitalis/pull/1043) [#1028](https://github.com/mrkbac/digitalis/pull/1028)
- Gauge, Indicator, Variable Slider, Table and Playback Performance keep their numbers and rows in place while live values change. State Transitions supports two-finger zoom and stays responsive with many series. [#1053](https://github.com/mrkbac/digitalis/pull/1053) [#996](https://github.com/mrkbac/digitalis/pull/996)
- Stepping follows a panel clicked inside a tab, and the Image panel reads a pixel only from its right-click or long-press menu (**Read this pixel**), no longer on hover or click. [#1070](https://github.com/mrkbac/digitalis/pull/1070)
- Rosbridge connections work again, and the app no longer reloads itself right after opening in Safari or leaves a broken copy after an update. [#1024](https://github.com/mrkbac/digitalis/pull/1024) [#1023](https://github.com/mrkbac/digitalis/pull/1023) [#1027](https://github.com/mrkbac/digitalis/pull/1027) [#1050](https://github.com/mrkbac/digitalis/pull/1050)
- A tiny malicious CBOR or msgpack message can no longer make the tab allocate hundreds of MB. TIFF textures of 3D models show the right colors for more files, and the Map loads more kinds of GeoTIFFs. [#999](https://github.com/mrkbac/digitalis/pull/999) [#1003](https://github.com/mrkbac/digitalis/pull/1003)
- Fixes: trimmed clips keep earlier static transforms; Plot legend values stay when a setting changes while paused, and clicking a new Plot no longer seeks to a wrong time; a layout's **Export…** exports that layout; the comparison Log follows the side you switch to; Table shows int64 arrays as a list; Raw Messages shows the first message and offers a value's actions on a tap; phones can drag panels into and out of tabs in **All panels**; private Safari windows say a live connection isn't recorded; sandboxed extension panels show in separate windows; closed Image and 3D panels free their memory; and smaller touch, keyboard and dark mode fixes. [#1000](https://github.com/mrkbac/digitalis/pull/1000) [#1001](https://github.com/mrkbac/digitalis/pull/1001) [#1075](https://github.com/mrkbac/digitalis/pull/1075) [#1025](https://github.com/mrkbac/digitalis/pull/1025) [#1026](https://github.com/mrkbac/digitalis/pull/1026) [#1032](https://github.com/mrkbac/digitalis/pull/1032) [#1046](https://github.com/mrkbac/digitalis/pull/1046) [#1008](https://github.com/mrkbac/digitalis/pull/1008) [#1005](https://github.com/mrkbac/digitalis/pull/1005) [#1044](https://github.com/mrkbac/digitalis/pull/1044) [#1048](https://github.com/mrkbac/digitalis/pull/1048) [#1006](https://github.com/mrkbac/digitalis/pull/1006) [#1049](https://github.com/mrkbac/digitalis/pull/1049) [#1051](https://github.com/mrkbac/digitalis/pull/1051) [#1020](https://github.com/mrkbac/digitalis/pull/1020) [#1069](https://github.com/mrkbac/digitalis/pull/1069) [#1072](https://github.com/mrkbac/digitalis/pull/1072)

- Step through the clicked panel's own messages: click an image, a Camera Grid camera or a single-topic panel such as Raw Messages, Table or Gauge, then use the arrow keys or step buttons to go message by message while all panels move along. The playback bar shows which topic the steps follow and can keep it. [#981](https://github.com/mrkbac/digitalis/pull/981)
- Steps can also go from one state change to the next after clicking a State Transitions panel, or from one event to the next after clicking an event in the **Events** sidebar. Both can be pinned from the step menu. [#988](https://github.com/mrkbac/digitalis/pull/988) [#992](https://github.com/mrkbac/digitalis/pull/992)
- **Show on playback bar** on a State Transitions series colors the seek bar by that state, so you can follow it without the panel open; point at the bar to read the state at that time. [#983](https://github.com/mrkbac/digitalis/pull/983)
- **Inspect objects** in 3D and Image has a **Placement** tab that explains where the selected object is drawn and why: its position, message or playback time, and every transform behind it with how fresh each sample is. While stepping in 3D, it highlights what changed. [#980](https://github.com/mrkbac/digitalis/pull/980) [#991](https://github.com/mrkbac/digitalis/pull/991)
- A selected object in 3D and Image stays selected while you step or seek (image annotations excepted), and a selected marker stays selected when its topic deletes and adds it again. [#984](https://github.com/mrkbac/digitalis/pull/984)
- Camera Grid can show how far each camera's image is ahead of or behind the camera you clicked last (**Show time difference**). [#985](https://github.com/mrkbac/digitalis/pull/985)
- Plot gives correct results for spectra of evenly sampled data, range statistics on large values, smoothing and `.@integral` after an infinite sample, and `.@max_age` at the exact limit. Range statistics for 180,000 points refresh in 1.1 ms instead of 18.7 ms (median of 40 runs, in Node). [#968](https://github.com/mrkbac/digitalis/pull/968)
- Map: **Re-center** moved into the button bar, and the coordinates under the cursor show only with **Cursor coordinates** in the panel settings (right-click or long press still copies them). [#986](https://github.com/mrkbac/digitalis/pull/986)
- Live connections keep every part of a recording across reconnects, and going back shows the right pose when two transforms arrived at the same time. [#971](https://github.com/mrkbac/digitalis/pull/971) [#972](https://github.com/mrkbac/digitalis/pull/972)
- Fixes: the first change of a panel setting and edits right after switching layouts are saved, undo skips steps replaced before a reload, and the sidebar goes back to the same panel's settings after visiting another page. [#977](https://github.com/mrkbac/digitalis/pull/977) [#978](https://github.com/mrkbac/digitalis/pull/978) [#987](https://github.com/mrkbac/digitalis/pull/987)

## 2026-12-27

- The proxy extension is now in the Chrome Web Store, and the help for a blocked `ws://` connection opens its store page. Remove a copy installed from the zip file first, or every message arrives twice. Maps loaded through the extension are also kept for offline use. [#965](https://github.com/mrkbac/digitalis/pull/965) [#973](https://github.com/mrkbac/digitalis/pull/973)
- Map downloads (GeoJSON, GPX, KML) hold every position of a recording, also beyond a million, start a new segment after a GPS outage, and **Zoom to data** works past an impossible latitude. [#975](https://github.com/mrkbac/digitalis/pull/975)
- Fixes: several recordings opened together keep playing past a file without the selected topic, CSV `ts` columns in milliseconds, microseconds or nanoseconds open at the right time, extension message converters get every message while their panel is hidden, user scripts no longer use future input after a seek or hide a recorded topic of the same name, 3D keeps a frame's earlier parent after seeking back, and a link's time no longer applies to an unrelated recording. [#966](https://github.com/mrkbac/digitalis/pull/966) [#967](https://github.com/mrkbac/digitalis/pull/967) [#970](https://github.com/mrkbac/digitalis/pull/970) [#969](https://github.com/mrkbac/digitalis/pull/969) [#976](https://github.com/mrkbac/digitalis/pull/976) [#979](https://github.com/mrkbac/digitalis/pull/979)
- **Breaking:** `.@quat` now turns by yaw, then pitch, then roll, so it undoes `.@ypr`. Paths that give it more than one non-zero angle return a different quaternion; yaw-only paths are unchanged. [#961](https://github.com/mrkbac/digitalis/pull/961)
- Map: **Go to coordinates…** in the panel's **More** menu moves to a pasted position and pins it. It reads decimal degrees, degrees with minutes and seconds, plus codes, map links and `geo:` addresses. [#944](https://github.com/mrkbac/digitalis/pull/944)
- Map: **Open GeoJSON, GPX or KML…** in the **More** menu shows a file from the device as a layer, KMZ included, for example a planned route next to the recorded track. Such files can also be added from a web address. [#945](https://github.com/mrkbac/digitalis/pull/945)
- Map shows odometry and planned paths next to the GPS track; turn them on in **Settings › Topics**. When the data doesn't link the robot's frames to GPS, the map says what is missing instead of guessing a place. [#946](https://github.com/mrkbac/digitalis/pull/946)
- Digitalis comes back to the same recording or live connection, at the same time, after a reload or when a phone closes the installed app. A local file it can't reopen by itself is asked for, then playback continues where it was. [#958](https://github.com/mrkbac/digitalis/pull/958)
- Dragging the timeline on a slow source, such as a recording opened by URL, keeps the panels and playhead updating. Compressed GeoTIFFs without overviews get sharp up to 3 times faster in Map and 3D. [#957](https://github.com/mrkbac/digitalis/pull/957) [#948](https://github.com/mrkbac/digitalis/pull/948)

## 2026-12-26

- **Record video** in the top bar saves the whole layout, or up to 4 panels, as a video in 16:9, 9:16, 1:1 or 4:3, for a set length or until you stop it. Works in Chrome and Edge on a computer. [#926](https://github.com/mrkbac/digitalis/pull/926)
- See how late messages arrive: **Topic Health**'s detailed statistics show **Delay** and **Max delay**, colored above a limit you set, and `.@delay` on a topic (e.g. `/imu.@delay`) plots the delay in seconds in Plot and any panel that takes a message path. [#923](https://github.com/mrkbac/digitalis/pull/923)
- The Image panel shows a pixel's value under the mouse, or keeps reading a tapped pixel while the recording plays. One-channel and depth images show the number in the message, not the drawn color. [#922](https://github.com/mrkbac/digitalis/pull/922)
- The Log panel shows identical messages in a row as one line with a count; click the count to list them. Turn it off with **Group repeats**. [#920](https://github.com/mrkbac/digitalis/pull/920)
- Right-click or long-press to copy what is under the pointer: a position, plus code or map link in Map and 3D (or **Measure from here**), a Table cell or row as JSON, and topic, frame or node names in Transform Tree, Topic Health and Topic Graph. A long press also opens the menu of Image, Plot and Camera Grid on phones and tablets. [#925](https://github.com/mrkbac/digitalis/pull/925) [#927](https://github.com/mrkbac/digitalis/pull/927) [#928](https://github.com/mrkbac/digitalis/pull/928) [#930](https://github.com/mrkbac/digitalis/pull/930) [#931](https://github.com/mrkbac/digitalis/pull/931) [#924](https://github.com/mrkbac/digitalis/pull/924)
- Image, State Transitions and Topic Graph can copy their picture or save it as a PNG. [#921](https://github.com/mrkbac/digitalis/pull/921) [#929](https://github.com/mrkbac/digitalis/pull/929) [#931](https://github.com/mrkbac/digitalis/pull/931)
- Map can be saved as **GeoJSON**, **GPX** or **KML** with all shown tracks, measurements and pins, or copied and saved as a picture with its scale bar, legends and credits, from the panel's **More** menu. [#936](https://github.com/mrkbac/digitalis/pull/936)
- Map has one button bar with a **Measuring tools** menu and a shorter right-click menu that also works while measuring, with **Finish measurement** and **Delete point**. Panning pauses following, and **Re-center** follows again. [#962](https://github.com/mrkbac/digitalis/pull/962) [#934](https://github.com/mrkbac/digitalis/pull/934) [#952](https://github.com/mrkbac/digitalis/pull/952)
- Map tracks can show only their last seconds (**Trail (seconds)**), the position arrow can turn by a heading from any message (**Heading path**), and measurements and pins are saved with the layout. [#937](https://github.com/mrkbac/digitalis/pull/937) [#939](https://github.com/mrkbac/digitalis/pull/939) [#938](https://github.com/mrkbac/digitalis/pull/938)
- Large GeoTIFFs load much faster in Map and 3D, files that never appeared before now do, and they stay sharp when zoomed in instead of being shrunk to 4096 px. [#947](https://github.com/mrkbac/digitalis/pull/947)
- Digitalis works offline in a normal browser tab after about half a minute online, every panel included. Map areas you have seen stay available offline (with the default OpenFreeMap tiles), and sign-in and an open catalog recover by themselves when the connection is back. [#941](https://github.com/mrkbac/digitalis/pull/941) [#940](https://github.com/mrkbac/digitalis/pull/940) [#942](https://github.com/mrkbac/digitalis/pull/942)
- Pasting a robot's WebTransport bridge link in Open connects to it directly. The first connect waits for Chrome's local network prompt instead of failing, and the error names the likely causes. [#943](https://github.com/mrkbac/digitalis/pull/943)
- On phones, the panel tabs stay in reach under an open sidebar, the Open screen's bottom row fits on one line (the version moved to Settings > About), deep Transform Trees keep names readable, the guide stays inside the screen, and a quick tap on a busy page no longer opens the panel menu. [#956](https://github.com/mrkbac/digitalis/pull/956) [#933](https://github.com/mrkbac/digitalis/pull/933) [#919](https://github.com/mrkbac/digitalis/pull/919) [#953](https://github.com/mrkbac/digitalis/pull/953) [#949](https://github.com/mrkbac/digitalis/pull/949)
- Layouts can be opened from the command palette. Smaller fixes: pointing at a corner where panels meet highlights both dividers, panel settings keep room for the scrollbar, and the app loads 10 KB less at start. [#954](https://github.com/mrkbac/digitalis/pull/954) [#955](https://github.com/mrkbac/digitalis/pull/955) [#959](https://github.com/mrkbac/digitalis/pull/959) [#963](https://github.com/mrkbac/digitalis/pull/963)
- On phones, the settings sidebar opens on the panel in view instead of the layout's first panel. Transform Tree shows full frame names on touchscreens, and a panel guide's live demo loads its settings again. [#912](https://github.com/mrkbac/digitalis/pull/912) [#911](https://github.com/mrkbac/digitalis/pull/911) [#917](https://github.com/mrkbac/digitalis/pull/917)
- Screen readers name many more controls, such as settings fields, sliders and the playback time, keyboard focus is visible on text fields and the 3D view, and tabs and hidden settings rows are no longer drawn faded. [#916](https://github.com/mrkbac/digitalis/pull/916)
- Rows, columns, and legends in panels, and the playback bar and tabs, stay in place while their contents change. Topic colors stay readable and also appear on hidden topics. [#914](https://github.com/mrkbac/digitalis/pull/914) [#913](https://github.com/mrkbac/digitalis/pull/913) [#915](https://github.com/mrkbac/digitalis/pull/915)

## 2026-12-25

- Plot follows your fingers when you drag or pinch it on a phone instead of falling behind. In an emulated phone test with 6 series at 200 Hz, a pinch went from 8 to 36 chart updates per second. Dragging State Transitions keeps up on slow devices too. [#906](https://github.com/mrkbac/digitalis/pull/906) [#910](https://github.com/mrkbac/digitalis/pull/910)
- Playback does less work: panels update at most once per screen frame, tables, logs, and small charts redraw less, and **Topic health** and **Source info** stop redrawing while a recording is paused. [#909](https://github.com/mrkbac/digitalis/pull/909) [#908](https://github.com/mrkbac/digitalis/pull/908)
- **Recently deleted** in the Layouts sidebar brings back deleted layouts that were synced, and **Older versions** in a layout's menu goes back to an earlier save. The organization server keeps deleted layouts and older versions for 30 days. [#903](https://github.com/mrkbac/digitalis/pull/903)
- Permanently delete a layout and all its older versions from **Recently deleted**, or a single version from **Older versions**, for example one that contains an access token. Both ask first, because this can't be undone. [#905](https://github.com/mrkbac/digitalis/pull/905)

## 2026-12-24

- When you're signed in to your organization's server, personal layouts and settings such as color scheme, timestamps, and the agent's model and instructions follow you to every device. If two devices save the same layout, you keep both. API keys, notifications, and other device-specific options stay local. [#896](https://github.com/mrkbac/digitalis/pull/896) [#897](https://github.com/mrkbac/digitalis/pull/897)
- Extensions run separately from the app, so a busy extension panel slows the app down less, and extensions built for React 18 load again. Turn this off in **Settings** > **Advanced** > **Keep extensions separate from the app**. [#890](https://github.com/mrkbac/digitalis/pull/890)
- **Install** on a marketplace extension now installs it in the browser instead of showing an error, and the button is also in the list. [#884](https://github.com/mrkbac/digitalis/pull/884)
- Connect through your own Headscale server by setting **Settings** > **Advanced** > **Headscale server**. Left empty, Tailscale's own server is used as before. [#889](https://github.com/mrkbac/digitalis/pull/889)
- Cloudini point clouds decode 1.3 to 1.9 times faster in the V6 format and up to 2.2 times faster in V5. [#879](https://github.com/mrkbac/digitalis/pull/879)
- Preview builds sign in on their own, with read-only access, while your browser is signed in to the organization server. [#891](https://github.com/mrkbac/digitalis/pull/891)
- In 3D, panning keeps the ground under your cursor or finger at every zoom level and angle, and scrolling or pinching zooms toward the cursor. Middle-drag now pans instead of zooming. [#888](https://github.com/mrkbac/digitalis/pull/888)
- Rotate the 3D view by holding Shift and scrolling with two fingers on a trackpad, or by twisting two fingers on a touchscreen. Existing gestures keep their meaning. [#887](https://github.com/mrkbac/digitalis/pull/887)
- **Measure delta** in Plot shows statistics for the visible range right away, without placing markers, and adds a peak-to-peak column. The statistics follow zooming, panning, and playback. [#877](https://github.com/mrkbac/digitalis/pull/877)
- Shade a Plot's background instead of drawing a line. Choose **Shading while true** for a condition such as `/a.x > 2`, or **Shading by value** to color and label each value, such as a mode. [#880](https://github.com/mrkbac/digitalis/pull/880)
- Plot series can show a rolling RMS or standard deviation, or replace outliers. Choose the **Rolling function** next to **Rolling window (samples)**. The moving average stays the default. [#878](https://github.com/mrkbac/digitalis/pull/878)
- End a Plot or Watch path with `.@unwrap` to remove jumps where an angle in radians wraps around. Add `.@derivative` after it for a turn rate without spikes. [#876](https://github.com/mrkbac/digitalis/pull/876)
- Message path inputs color topics like the rest of the app and add light syntax colors. Only the wrong part of a broken path is marked in red and underlined, and an unclosed bracket or quote says so. Topic names are also colored in the remaining places that showed them plain, including panel settings, **Topic health**, Map popups and legend, 3D hover tooltips, and Camera Grid labels. [#866](https://github.com/mrkbac/digitalis/pull/866) [#868](https://github.com/mrkbac/digitalis/pull/868) [#894](https://github.com/mrkbac/digitalis/pull/894)
- Digitalis no longer opens PX4 ULog files (`.ulg`, `.ulog`). You can remove ULog entries left in your recent files. [#893](https://github.com/mrkbac/digitalis/pull/893)

## 2026-12-23

- The guide has a **Message paths** page: how to write paths, filters, math and variables, and every function such as `.@derivative` with an example. The list comes from the functions themselves, and the suggestions in path inputs now say what each function does. [#882](https://github.com/mrkbac/digitalis/pull/882)
- The guide covers more than panels. New pages explain opening recordings, connecting to a robot, playback, topics, variables, layouts, links, comparing, exporting, the agent, extensions and keyboard shortcuts. [#883](https://github.com/mrkbac/digitalis/pull/883)
- Paths that combine topics can limit how old the other topic's value may be: `(/a.x - /b.x).@max_age(0.5)` leaves out values where `/b.x` is more than 0.5 s old. [#881](https://github.com/mrkbac/digitalis/pull/881)
- On phones, **Ask the agent** on the **Open** screen now shows the assistant. The right sidebar used to open underneath that screen, so nothing seemed to happen. [#873](https://github.com/mrkbac/digitalis/pull/873)
- Playback uses less of the main thread. The time field in the playback bar no longer renders again on every tick, only its text changes: with one idle panel, script time while playing dropped from 16% to 8.5% in a headless test build. [#859](https://github.com/mrkbac/digitalis/pull/859)
- The **State Transitions** panel does less work while playing. Its toolbar, tooltip and chart wrapper no longer render again on every playback tick, only the playback bar moves: script time dropped from about 37% to 27% in a headless test build with five series. [#860](https://github.com/mrkbac/digitalis/pull/860)
- Plots over a path (**Path (accumulated)**) mark the playhead with a dot on each series, so you can see where a robot is along its path as you play or scrub. [#875](https://github.com/mrkbac/digitalis/pull/875)
- The **Table** panel keeps up with fast topics. Its toolbar, the expand buttons and the page controls no longer render again on every message, only the cells do: script time dropped from about 41% to 25% in a headless test build with 40 rows at 50 messages per second. [#861](https://github.com/mrkbac/digitalis/pull/861)
- On phones, Back from the panels closes the open recording or connection and returns to **Open**. Before, it stayed open behind the **Open** screen. Back still closes an open menu, dialog, or sidebar first. [#870](https://github.com/mrkbac/digitalis/pull/870)
- Typing `{` in a message path keeps the cursor between the braces, so the filter no longer ends up behind the `}`. [#867](https://github.com/mrkbac/digitalis/pull/867)
- On phones, the app bar shows one Digitalis logo instead of two while no source is open. The logo and name together open the app menu. [#871](https://github.com/mrkbac/digitalis/pull/871)
- When an extension can't run because it was built for an older React version, such as **3D Tiles** from the marketplace, the error message now says so. [#886](https://github.com/mrkbac/digitalis/pull/886)
- The profile menu shows your app login and Tailscale in two sections with a separator between them. The **Tailscale** section shows the signed-in Tailscale user. Long texts wrap instead of running off the screen on phones. [#874](https://github.com/mrkbac/digitalis/pull/874)
- On phones, the search and connect box on the **Open** screen has the full width, with its buttons below. It was squeezed to almost nothing before. [#872](https://github.com/mrkbac/digitalis/pull/872)
- Message path inputs no longer turn red for a valid path. A path whose topic is not in the current data gets a dotted underline instead, and Plot accepts a number for a reference line without marking it. Broken paths stay red, and hovering says why. [#865](https://github.com/mrkbac/digitalis/pull/865)

## 2026-12-22

- The assistant can fill a Watch panel with many values in one step and look up live messages by time. It says when it shows only part of what you asked for. In the topic list, **Open in** offers **Watch** for topics and fields, including several at once. [#857](https://github.com/mrkbac/digitalis/pull/857)
- Playback uses less CPU in every layout. The playback bar now renders about 16 components per tick instead of 55. In a test with one Plot panel, main-thread script time fell from 23.6% to 12.4% of one core. 3D, Image, extension, and Raw Messages panels also skip repeated renders during playback. [#848](https://github.com/mrkbac/digitalis/pull/848) [#851](https://github.com/mrkbac/digitalis/pull/851) [#852](https://github.com/mrkbac/digitalis/pull/852)
- Recordings opened by URL use much less CPU in the background reader. Over 10 seconds of playback in a test, reader CPU time fell from 4.4 s to about 2 s. [#849](https://github.com/mrkbac/digitalis/pull/849)
- Recordings with large compressed messages, such as point clouds and images, buffer a little faster after a seek: the reader skips one copy of every compressed chunk. [#855](https://github.com/mrkbac/digitalis/pull/855)
- Watch keeps the frame rate up while many values flash. In a test with 26 rows updating at 20 Hz, uncapped frame rates rose from 58–95 fps to 222–255 fps. [#858](https://github.com/mrkbac/digitalis/pull/858)
- Digitalis now runs only in the browser, where you can install it as an app. The Electron desktop app is removed, along with the native ROS 1 and Velodyne connections that only it supported. ROS 1 bags, Rosbridge, and Velodyne scans in 3D still work. [#853](https://github.com/mrkbac/digitalis/pull/853) [#854](https://github.com/mrkbac/digitalis/pull/854)
- Links always open in the browser, and **Open links in** is gone from Settings. URDF layers that point to a local file path now show an error that says what to use instead. [#856](https://github.com/mrkbac/digitalis/pull/856)
- The **Log** panel does less layout work while it follows the playhead of a recording. Rows are added and measured in blocks of eight instead of one per message: layout and style time dropped by about 20% in a headless test build with a recording at 50 messages per second. On a live connection the newest row is still added per message, and only rows leaving at the top go in blocks. [#862](https://github.com/mrkbac/digitalis/pull/862)

## 2026-12-21

- Open **What's new** from the app menu or the command palette to read this changelog in Settings. [#835](https://github.com/mrkbac/digitalis/pull/835)
- Orbiting and panning 3D stays smooth with large point clouds on high-DPI screens. While the camera moves and frames fall behind, the panel draws at a lower resolution and sharpens again when the camera stops. In a software-rendered benchmark of a 262,000-point scan at phone size (pixel ratio 3), median frame time while orbiting fell from 2,570 ms to 921 ms at full resolution and to 257 ms at reduced resolution. At 1280 × 800 and pixel ratio 1, it fell from 502 ms to 219 ms. [#834](https://github.com/mrkbac/digitalis/pull/834)
- Topic names are colored by segment throughout the app, including the Topics sidebar, path suggestions, panel titles, and **Source info**. The same segment always has the same color, with readable contrast in light and dark themes. [#836](https://github.com/mrkbac/digitalis/pull/836) [#838](https://github.com/mrkbac/digitalis/pull/838)
- Topic pickers in panel settings show whole topic names, and search matches every word anywhere in the topic. With a recording open, each topic also shows its message rate, and image topics show a still frame from the playhead. [#836](https://github.com/mrkbac/digitalis/pull/836) [#837](https://github.com/mrkbac/digitalis/pull/837) [#839](https://github.com/mrkbac/digitalis/pull/839)
- Message path filters and expressions support `and`, `or`, `not`, parentheses, and `null` checks, such as `{status=="ok" or status=="warn"}` or `{field==null}`. [#840](https://github.com/mrkbac/digitalis/pull/840)
- 3D and Image advertise the goal, point, and pose estimate topics only after you first use the publish tool, so they no longer appear as publishers on live connections before then. [#841](https://github.com/mrkbac/digitalis/pull/841)

## 2026-12-20

- Combine fields with arithmetic and comparisons in message paths, such as `/a.x - /b.y`, `(/a.values[0] + $offset) / 2` or `/a.status == "ready"`. This works wherever math modifiers already do, including Plot, Raw Messages, Gauge, Indicator, State Transitions, and Map. Fields of other topics use their latest message at or before the current one. In a benchmark with 50 series and 20,000 messages each, plain paths stayed as fast as before (median 88.9 ms versus 91.4 ms), and 50 expression series took 105 ms. [#791](https://github.com/mrkbac/digitalis/pull/791)
- Connect to a Foxglove bridge over WebTransport by entering an `https://` URL. Each subscription gets its own stream, so a large camera topic on a weak link no longer holds up smaller topics. Add `#sha256=<hash>` to the URL to trust a short-lived self-signed certificate. [#816](https://github.com/mrkbac/digitalis/pull/816)
- On phones, long-press a tile in **All panels** to lift it. Other tiles slide aside as you drag, the list scrolls at its edges, and Android vibrates on each step. [#829](https://github.com/mrkbac/digitalis/pull/829)
- Camera Grid fits its automatic layout to the panel's shape. Cameras stack in a column on an upright phone and spread out in a row on a wide panel, without black bands between tiles. [#830](https://github.com/mrkbac/digitalis/pull/830)
- The performance readout in the app bar is now a compact box with fps, worst frame time, heap use, and a 30-second sparkline of the slowest frames. Hover or tap it for the full breakdown. [#828](https://github.com/mrkbac/digitalis/pull/828)
- On phones, Back closes the open dialog, menu, or popover instead of switching to **Open**. From the sample catalog, Back returns to the **Open** start view. From there, Back returns to the current recording. [#823](https://github.com/mrkbac/digitalis/pull/823)
- Long-press Plot, Camera Grid, or Image on Android to open its context menu. Plot's CSV downloads, **Copy image**, and **Save as PNG**, and Camera Grid's **Download image** and **Copy image**, are now also in the **More** menu, so iOS and mouse users can reach them without right-clicking. **Copy values at cursor** stays in the context menu. [#821](https://github.com/mrkbac/digitalis/pull/821)
- Copy the current frame from Image with the new **Copy image** button. [#821](https://github.com/mrkbac/digitalis/pull/821)
- Tap a settings field label to show its help, or an error icon to show its message. On touchscreens, row actions that a mouse reveals on hover, such as copy in Parameters and Log, stay visible. [#820](https://github.com/mrkbac/digitalis/pull/820)
- Reopening a sidebar shows the tab it was closed from. Windows opened with **New window** or **Restore monitor setup** show their title right away. [#833](https://github.com/mrkbac/digitalis/pull/833) [#831](https://github.com/mrkbac/digitalis/pull/831)
- 3D no longer floods the browser console with "Missing transform" warnings while seeking. Errors that last longer than three seconds still reach the panel log. [#827](https://github.com/mrkbac/digitalis/pull/827)

## 2026-12-19

- Closing a source returns you to **Open**. Choose **Open empty workspace** to edit layouts without loading data. [#813](https://github.com/mrkbac/digitalis/pull/813)
- Choose a **Recording folder** in **Live history** settings to save finished live recordings outside browser storage. [#794](https://github.com/mrkbac/digitalis/pull/794)
- While folder access is pending, recordings can use up to four times the disk budget, subject to browser limits. An alert tells you if older recordings were deleted. [#794](https://github.com/mrkbac/digitalis/pull/794)
- If live recording fails, the timeline limits seeking to history still available in memory. [#798](https://github.com/mrkbac/digitalis/pull/798)
- Search settings dropdowns with eight or more options. Press Enter to select the first match. [#819](https://github.com/mrkbac/digitalis/pull/819)
- Drag sideways to adjust numeric settings on touchscreens. Vertical swipes still scroll. [#818](https://github.com/mrkbac/digitalis/pull/818)
- Renaming the current layout preserves its undo history. [#803](https://github.com/mrkbac/digitalis/pull/803)
- Long-press and drag tiles in **All panels** to reorder panels within a tab without resizing the splits. [#810](https://github.com/mrkbac/digitalis/pull/810)
- On phones, **Source info** fills the screen. Back closes it and keeps the recording open. [#810](https://github.com/mrkbac/digitalis/pull/810) [#817](https://github.com/mrkbac/digitalis/pull/817)
- Finish a Map measurement, undo the last point, or delete the measurement using on-screen buttons. [#822](https://github.com/mrkbac/digitalis/pull/822)
- On phones, recording names and details now fit on two lines. Touch drags work more reliably on the timeline and Plot legend. [#824](https://github.com/mrkbac/digitalis/pull/824)

## 2026-12-18

- Open local files, import layouts, and compare recordings in Firefox and Safari, including on phones. [#796](https://github.com/mrkbac/digitalis/pull/796)
- Digitalis starts Tailscale in advance for signed-in users with a recent connection. In Chrome, tapping a recent waited 0.4 ms for a running node versus 3.36 s for a cold start. These medians exclude connecting to the robot (200 ms round trip, 20 Mbit/s). [#814](https://github.com/mrkbac/digitalis/pull/814)
- Pinch to zoom and pan with two fingers in Image and Plot. Double-tap an image to zoom in 2.5× or reset the view. [#812](https://github.com/mrkbac/digitalis/pull/812)
- Tap to select objects or measure distances in 3D. Drag measurement points in 3D and Map. [#811](https://github.com/mrkbac/digitalis/pull/811)
- On phones, Back closes the topmost settings page, panel picker, or guide first. [#797](https://github.com/mrkbac/digitalis/pull/797)
- Phones and narrow windows show one panel at a time without rearranging your desktop layout. The selected panel survives reloads and reconnects. [#790](https://github.com/mrkbac/digitalis/pull/790)
- Switch panels from the bottom bar or open **All panels** to jump to any panel. [#792](https://github.com/mrkbac/digitalis/pull/792)
- Tap **+** to add a panel or **More** to change it. The full-screen picker shows descriptions without hovering. [#792](https://github.com/mrkbac/digitalis/pull/792)
- Open settings, topics, alerts, and panel guides as full-screen pages on phones. [#790](https://github.com/mrkbac/digitalis/pull/790) [#792](https://github.com/mrkbac/digitalis/pull/792)
- Browse extensions on phones in a stacked list with readable descriptions and version details. [#809](https://github.com/mrkbac/digitalis/pull/809)
- Drag the timeline to seek on touchscreens. Play and seek buttons now have 44 × 44 pixel tap targets. [#790](https://github.com/mrkbac/digitalis/pull/790)
- On supported devices, Digitalis keeps the screen awake during playback and live viewing. Pause or hide the tab to let the screen dim again. [#790](https://github.com/mrkbac/digitalis/pull/790)

## 2026-12-17

- Ask the agent to build a complete dashboard in one call, switch layouts, or rename them. [#786](https://github.com/mrkbac/digitalis/pull/786) [#789](https://github.com/mrkbac/digitalis/pull/789)
- Search recent local and remote MCAPs through the agent. It can rebuild missing indexes, including for interrupted recordings. [#782](https://github.com/mrkbac/digitalis/pull/782)
- Filter recordings with `has:movement` to find GPS tracks spanning at least 50 metres. [#782](https://github.com/mrkbac/digitalis/pull/782)
- Browser agents can use Digitalis tools through page controls even when they cannot run page scripts. [#784](https://github.com/mrkbac/digitalis/pull/784)
- Copy individual timestamps and counts or the entire recording summary from **Source info**. [#793](https://github.com/mrkbac/digitalis/pull/793)
- Changing a comparison offset now updates gap and activity times in **Source info** and **Topic health**. [#799](https://github.com/mrkbac/digitalis/pull/799)
- Switch cameras while paused without briefly seeing earlier video frames. [#795](https://github.com/mrkbac/digitalis/pull/795)
- Unchanged panels skip repeat video decoding. In a paused test with two Image panels and one 3D panel, switching cameras took 9 frame decodes instead of 27. [#800](https://github.com/mrkbac/digitalis/pull/800)
- Image matches calibration to the selected camera more reliably when several cameras share a topic prefix. [#805](https://github.com/mrkbac/digitalis/pull/805)
- In 3D, poses without a coordinate frame now inherit the path’s frame. [#788](https://github.com/mrkbac/digitalis/pull/788)
- Gauge now displays signed and unsigned 64-bit integers. [#787](https://github.com/mrkbac/digitalis/pull/787)
- Cross-topic calculations keep the correct reference sample after seeking in Watch or using topic aliases. [#802](https://github.com/mrkbac/digitalis/pull/802)
- Map flags unsupported track color formulas that use variables, other topics, or time-series operations. [#804](https://github.com/mrkbac/digitalis/pull/804)

## 2026-12-16

- Ask the agent to undo one or more of its edits to the current layout. [#780](https://github.com/mrkbac/digitalis/pull/780)
- Reopen saved live sessions, and recordings in catalog folders, by link in a browser with access to them. Other local files can't be reopened by link. [#783](https://github.com/mrkbac/digitalis/pull/783)
- Browser agents ask before replacing an open data source and keep their tools available across switches. [#779](https://github.com/mrkbac/digitalis/pull/779) [#781](https://github.com/mrkbac/digitalis/pull/781)
- In the installed app, drag pop-out windows by the title bar without covering the panel toolbar. [#777](https://github.com/mrkbac/digitalis/pull/777)

## 2026-12-15

- Rewind to the oldest saved part of a live session and play back through reconnects. Only recent data needs to stay in memory. [#773](https://github.com/mrkbac/digitalis/pull/773)
- Live recordings write partial chunks after about five seconds. On slow streams, a tab crash could previously lose minutes of data. [#771](https://github.com/mrkbac/digitalis/pull/771)
- Open **Quick panels** to inspect logs or publish a message without changing your layout. Choose **Pin to layout** to keep the panel. [#772](https://github.com/mrkbac/digitalis/pull/772) [#774](https://github.com/mrkbac/digitalis/pull/774)
- **Source info** reuses saved topic counts, rates, gaps, and sizes when you reopen an unchanged MCAP. [#775](https://github.com/mrkbac/digitalis/pull/775)
- Choose **Fit to data** to zoom a time plot to the enabled series and rescale both axes. [#766](https://github.com/mrkbac/digitalis/pull/766)
- The live playhead no longer flickers in the default time window. It disappeared 30 times before and zero times after in a six-second synthetic test at 5 Hz. [#768](https://github.com/mrkbac/digitalis/pull/768)
- Changing axis labels no longer shifts live plots. A 900-pixel plot with a one-second window resized 14 times in 10 seconds before the fix and zero times afterward. [#769](https://github.com/mrkbac/digitalis/pull/769)
- Closing a pop-out or picture-in-picture window returns the panel to its original position with settings intact. [#767](https://github.com/mrkbac/digitalis/pull/767)
- Pop-outs show a single toolbar, and the window title follows panel renames. [#761](https://github.com/mrkbac/digitalis/pull/761) [#767](https://github.com/mrkbac/digitalis/pull/767)

## 2026-12-14

- The playhead stays visible at the center or right edge as a plot follows playback. [#749](https://github.com/mrkbac/digitalis/pull/749)
- Live history exports use zstd when it saves at least 2% per MCAP chunk. In a benchmark with 60,000 small synthetic messages, exports shrank from 5.43 to 2.54 MB. Median export time rose from 18.0 to 33.8 ms. [#763](https://github.com/mrkbac/digitalis/pull/763)
- Ask the agent to find and search saved live sessions without opening **Recordings** first. [#764](https://github.com/mrkbac/digitalis/pull/764)
- Browser agents can call Digitalis tools directly through `window.digitalisTools`. Changes still require your approval. [#759](https://github.com/mrkbac/digitalis/pull/759)
- Choose **Already rectified** in Image or 3D to avoid correcting lens distortion twice. This keeps overlays aligned. [#752](https://github.com/mrkbac/digitalis/pull/752)
- Changing Image settings while paused no longer blanks the current frame. [#758](https://github.com/mrkbac/digitalis/pull/758)
- Right-click a plot and choose **Copy image** to paste the chart and legend together. [#755](https://github.com/mrkbac/digitalis/pull/755)
- Narrow peaks flicker less as plots scroll during playback. [#756](https://github.com/mrkbac/digitalis/pull/756)
- After seeking, cross-topic calculations use the reference value available at the sample’s timestamp. [#760](https://github.com/mrkbac/digitalis/pull/760)
- Use math modifiers when coloring map tracks by message path, for example to convert speeds. [#762](https://github.com/mrkbac/digitalis/pull/762)
- Step through every warning or error in Log, even when several share a timestamp. [#750](https://github.com/mrkbac/digitalis/pull/750)

## 2026-12-13

- Compare signals across topics in every Plot axis mode, Gauge, Indicator, Pie chart, Watch, Table, Raw Messages, and State Transitions. [#748](https://github.com/mrkbac/digitalis/pull/748)

## 2026-12-10

- Plot axis labels keep consistent precision so the chart stays steady while panning. [#747](https://github.com/mrkbac/digitalis/pull/747)
- Compare signals across topics in time-based plots, for example by subtracting a requested value from a measured one. Each sample uses the latest reference value received at or before it. The line starts once both signals have data. [#745](https://github.com/mrkbac/digitalis/pull/745)

## 2026-12-09

- Edit formatted text directly in Notes. Type `/` to insert tables, checklists, or code blocks. Notes still save and copy as Markdown. [#742](https://github.com/mrkbac/digitalis/pull/742)
- Type `/time` in Notes to bookmark the playhead. Click the link to revisit that moment. If the timestamp falls outside another recording, the link uses the offset from its start. [#742](https://github.com/mrkbac/digitalis/pull/742)

## 2026-12-07

- Explore an 18-second orchard U-turn in the panel guides. Scrub the same real recording across camera, lidar, GPS, and odometry views to compare what each sensor saw. [#738](https://github.com/mrkbac/digitalis/pull/738)
- Topic dropdowns keep their scroll position during playback, so you can select a topic further down the list while messages arrive. [#741](https://github.com/mrkbac/digitalis/pull/741)
- Switch the timeline preview camera or turn previews off in an embedded workspace. Changes apply immediately and last for that session. [#737](https://github.com/mrkbac/digitalis/pull/737)

## 2026-12-06

- Embed Digitalis in another site using the embed SDK and the new `/embed` page. The host can open local or remote recordings, connect to live sources, choose a layout, and control playback. [#735](https://github.com/mrkbac/digitalis/pull/735)
- Follow step-by-step guides for every built-in panel in the app or on the documentation site. Interactive demos let you try the controls, including publishing messages to a simulated robot. [#727](https://github.com/mrkbac/digitalis/pull/727) [#735](https://github.com/mrkbac/digitalis/pull/735)
- Ask the Agent on the start page to find a recording in the catalogs you opened this session and your recent sources, inspect it, and open it with panels set up in the same conversation. [#718](https://github.com/mrkbac/digitalis/pull/718)
- Connect the HTTPS Agent sidebar to an OpenAI-compatible server running over plain HTTP on another machine through the Digitalis Chrome proxy. [#726](https://github.com/mrkbac/digitalis/pull/726)
- Pan Camera Grid tiles with two fingers and pinch or scroll the mouse wheel to zoom around the cursor, from 0.5× to 50×. [#732](https://github.com/mrkbac/digitalis/pull/732)
- The panel picker uses sharp SVG previews for every built-in panel. The thumbnail assets shrank from **138 KB to 78 KB** before compression and now load separately from startup JavaScript. [#728](https://github.com/mrkbac/digitalis/pull/728)
- The fork’s GitHub repository is now named Digitalis. Existing repository links redirect to the new name. [#724](https://github.com/mrkbac/digitalis/pull/724)

## 2026-12-05

- Ask the agent to watch incoming messages for a threshold or state change and alert you when it happens. Watches start with the next message and can be canceled. [#703](https://github.com/mrkbac/lichtblick/pull/703)
- Record up to 30 seconds of panel playback as MP4 or WebM, depending on browser support. Arrange several panels side by side or stacked, including temporary panels created just for the clip. [#682](https://github.com/mrkbac/lichtblick/pull/682) [#700](https://github.com/mrkbac/lichtblick/pull/700) [#704](https://github.com/mrkbac/lichtblick/pull/704)
- Choose a fixed frame separately from the 3D display frame so accumulated scans stay aligned when localization jumps. [#697](https://github.com/mrkbac/lichtblick/pull/697)
- Live recording now recovers from a write backlog. When a message would push the backlog past 256 MiB it is skipped (a channel's first message is kept), a warning shows once per gap, and recording resumes when the backlog drops to half the limit. [#706](https://github.com/mrkbac/lichtblick/pull/706)
- Open an unfinished MCAP from the catalog after a tab closes or reloads. Files with a valid MCAP signature and no usable summary are listed as **No summary**. [#706](https://github.com/mrkbac/lichtblick/pull/706)
- Search for a topic directly in panel settings, or enter its name before it starts publishing. [#714](https://github.com/mrkbac/lichtblick/pull/714)
- Switch cameras in the Image panel to pick the calibration from the closest matching namespace. An explicit **None** stays in effect when the previous camera had a matching calibration. [#715](https://github.com/mrkbac/lichtblick/pull/715)
- Ask the agent to inspect the transform tree for disconnected or stale frames, attach a missing frame, or adjust its offset. [#692](https://github.com/mrkbac/lichtblick/pull/692)
- Ask how a panel setting works and jump to its control. The agent can read and change settings through the same controls the panel exposes. [#681](https://github.com/mrkbac/lichtblick/pull/681) [#695](https://github.com/mrkbac/lichtblick/pull/695)
- Ask about file sizes, compression, attachments, and rebuilt MCAP indexes, or check the incoming data rate and retained history on a live connection. [#702](https://github.com/mrkbac/lichtblick/pull/702)
- Read an answer as it streams and queue follow-up questions while it runs. Edit a question or retry with another model and switch between the saved versions. [#687](https://github.com/mrkbac/lichtblick/pull/687) [#690](https://github.com/mrkbac/lichtblick/pull/690) [#694](https://github.com/mrkbac/lichtblick/pull/694)
- Attach images to agent questions or dictate them in browsers with speech recognition. [#689](https://github.com/mrkbac/lichtblick/pull/689)
- Save recurring questions as shortcuts, set instructions for every answer, and find earlier conversations by searching their text or pinning them. [#680](https://github.com/mrkbac/lichtblick/pull/680) [#686](https://github.com/mrkbac/lichtblick/pull/686) [#683](https://github.com/mrkbac/lichtblick/pull/683)
- See the cost of OpenRouter answers when the server reports it, including token usage across tool calls. [#679](https://github.com/mrkbac/lichtblick/pull/679)
- Choose **Always allow** separately for agent scripts, screenshots, and clips in this browser. [#712](https://github.com/mrkbac/lichtblick/pull/712)
- Long Agent conversations can continue as the model’s context fills. Older tool results and chat history are compacted to make room for the next answer. [#719](https://github.com/mrkbac/digitalis/pull/719)

## 2026-12-04

- Ask the Agent sidebar about an open recording or live connection using your OpenRouter account. Click a timestamp in an answer to jump to the corresponding message. [#662](https://github.com/mrkbac/lichtblick/pull/662)
- Ask the agent to check a recording for empty topics, gaps, or rate drops, then jump to a finding. For custom calculations it can run analysis code over whole topics in a sandbox. [#666](https://github.com/mrkbac/lichtblick/pull/666)
- Build a multi-tab layout from chat. The agent can title panels, move them between tabs with their settings intact, and undo its layout edits. [#669](https://github.com/mrkbac/lichtblick/pull/669) [#670](https://github.com/mrkbac/lichtblick/pull/670) [#673](https://github.com/mrkbac/lichtblick/pull/673)
- Let a vision model inspect a panel screenshot with your approval. Filter the model picker by image support, price (free), or zero data retention. The retention filter also restricts where OpenRouter sends requests. [#666](https://github.com/mrkbac/lichtblick/pull/666) [#668](https://github.com/mrkbac/lichtblick/pull/668)
- Switch sidebar tabs while an answer runs or reopen one of the last 100 chats saved in this browser. The Agent tab indicates when a run needs approval. [#666](https://github.com/mrkbac/lichtblick/pull/666) [#671](https://github.com/mrkbac/lichtblick/pull/671)
- Browser assistants can inspect recordings and request layout changes through WebMCP when the browser exposes that API. Digitalis asks for approval before applying their edits. [#667](https://github.com/mrkbac/lichtblick/pull/667)
- Attach a sensor frame with a missing static transform to a parent in 3D or Transform Tree. Adjust translation and rotation against the live 3D view, then copy the calibration as URDF, YAML, or a static transform publisher command. [#660](https://github.com/mrkbac/lichtblick/pull/660)
- Copy a full-resolution PNG from the Image panel, or copy or download one from a Camera Grid tile. The export preserves rotation and flips and omits annotations. [#659](https://github.com/mrkbac/lichtblick/pull/659)
- Create a Tab panel directly from Add panel. It opens with two empty tabs ready to fill. [#657](https://github.com/mrkbac/lichtblick/pull/657)
- Dropping a recording onto the web app opens it without also triggering a browser download. [#661](https://github.com/mrkbac/lichtblick/pull/661)
- Use the Agent sidebar with your own OpenAI-compatible server, including local models served by Ollama, LM Studio, vLLM, or llama.cpp. [#677](https://github.com/mrkbac/lichtblick/pull/677)
- Copy a chat’s questions and answers as Markdown to share in notes or a ticket. [#676](https://github.com/mrkbac/lichtblick/pull/676)

## 2026-12-01

- Overlay segmentation masks, depth images, or other image topics on a camera feed. Adjust opacity and blending per layer, make white backgrounds transparent, and optionally synchronize layers by timestamp. [#652](https://github.com/mrkbac/lichtblick/pull/652)
- Expand an array in State Transitions into up to 32 rows per path. Group by index to follow each element, or by value to see when each flag was present. Enum values display their names. [#651](https://github.com/mrkbac/lichtblick/pull/651)
- Project annotations and 3D points with built-in support for equidistant fisheye calibration. The Image panel can display fields of view up to 180°. [#649](https://github.com/mrkbac/lichtblick/pull/649)
- Set a color map, gradient, and value range for 32-bit floating-point depth images (32FC1) to distinguish distances beyond the default 0–1 range. [#649](https://github.com/mrkbac/lichtblick/pull/649)
- Panels opened during a live Foxglove WebSocket session now receive the latest static transform for each child frame, including frames from multiple publishers on the same topic. [#648](https://github.com/mrkbac/lichtblick/pull/648)
- Foxglove WebSocket gives slow transfers more time after a disconnect. In a 512 kbit/s test with a 1.6 MB latched message, the old client reconnected four times in 90 seconds. The new client stayed connected after at most two retries. [#642](https://github.com/mrkbac/lichtblick/pull/642)
- A damaged LZ4 chunk in an MCAP or ROS 1 bag no longer prevents later valid chunks from decompressing. [#647](https://github.com/mrkbac/lichtblick/pull/647)
- The generated ROS 2 decoder reports truncated strings and arrays in MCAP messages instead of silently reading bytes from the next message. [#650](https://github.com/mrkbac/lichtblick/pull/650)
- When a new panel joins a recording scan that reads from start to finish, existing readers keep going. In a synthetic 320-chunk benchmark with three readers, the first two finished in **582 ms, down from 641 ms**. [#645](https://github.com/mrkbac/lichtblick/pull/645)

## 2026-11-30

- Live history remains seekable when large latched messages, such as maps, use up the history budget. The viewer keeps the requested maps and recent messages, which can take it over the configured budget. [#643](https://github.com/mrkbac/lichtblick/pull/643)
- Seeking backward in 3D keeps a conflicting static transform out of the frame tree if it was previously rejected for creating a cycle. [#644](https://github.com/mrkbac/lichtblick/pull/644)

## 2026-11-28

- Open a recording partway through and Plot, Map, Log, and State Transitions load the history around the playhead first. A long seek redirects the read toward the new position. [#612](https://github.com/mrkbac/lichtblick/pull/612) [#625](https://github.com/mrkbac/lichtblick/pull/625)
- The 3D panel shares its transform preload with other panels. In a recording benchmark with 3D and Plot, total read time fell from **7.29 s to 5.02 s** and bytes read fell from **4.97 GB to 2.92 GB**. [#629](https://github.com/mrkbac/lichtblick/pull/629)
- Open Map during a live session to see the GPS trail already buffered before the panel opened. [#612](https://github.com/mrkbac/lichtblick/pull/612)
- Open Log during a live session to see buffered messages and follow new ones without a gap. Log keeps up to **200,000 lines per topic**. [#622](https://github.com/mrkbac/lichtblick/pull/622) [#638](https://github.com/mrkbac/lichtblick/pull/638)
- Foxglove WebSocket reconnects preserve history and the paused position when the server reports the same session ID. A server restart with a new ID starts a fresh session and restores the panels. [#623](https://github.com/mrkbac/lichtblick/pull/623) [#637](https://github.com/mrkbac/lichtblick/pull/637)
- Rosbridge keeps a connection alive while subscribed messages are arriving, even if the topic-list request stalls. [#632](https://github.com/mrkbac/lichtblick/pull/632)
- Plot inserts earlier history one window at a time. Applying all windows for a million-point time series took **45–48 ms**, down from **3.47–3.51 s** in two benchmark runs. [#619](https://github.com/mrkbac/lichtblick/pull/619)
- State Transitions merges earlier history faster. Combining two 400,000-sample histories without thinning fell from **39 ms to 2.3 ms** in the benchmark. [#624](https://github.com/mrkbac/lichtblick/pull/624)
- Coloring a live GPS trail by a signal takes less CPU. Median track processing time per update fell from **4.5 ms to 1.4 ms** on a synthetic million-fix track with one color signal. [#630](https://github.com/mrkbac/lichtblick/pull/630)
- Switch back to a hidden Camera Grid tile to see its latest decoded frame, even on video streams that send a keyframe only at startup. [#620](https://github.com/mrkbac/lichtblick/pull/620)
- Scrub backward while 3D transforms are loading and frames that changed parent appear under the parent they had at the selected time. [#636](https://github.com/mrkbac/lichtblick/pull/636)

## 2026-11-27

- In a benchmark with one million latitude/longitude points, scatter plot downsampling fell from **325 ms to 30 ms**. [#596](https://github.com/mrkbac/lichtblick/pull/596)
- Plots preserve spikes next to gaps in the data. Changing another panel’s subscriptions no longer introduces false zero deltas or gaps in live derivatives. [#596](https://github.com/mrkbac/lichtblick/pull/596)
- Connect to Foxglove WebSocket servers that advertise shared schemas through SDK protocol v1.1. Subscribing to many topics at once now takes a single subscription message. [#595](https://github.com/mrkbac/lichtblick/pull/595)
- Use the Digitalis Chrome proxy to load plain HTTP map tiles, styles, PMTiles archives, and GeoTIFF overlays in the HTTPS viewer. [#591](https://github.com/mrkbac/lichtblick/pull/591)
- The Chrome proxy also connects the HTTPS viewer to plain WebSocket Rosbridge servers and loads robot meshes and textures from plain HTTP servers. [#591](https://github.com/mrkbac/lichtblick/pull/591)
- Seek or close a remote recording even when a read has stalled. Scrubbing an MCAP cancels obsolete reads and can recover a low-rate topic’s last message from overlapping chunks. [#594](https://github.com/mrkbac/lichtblick/pull/594)
- Seeking backward restores the robot’s recorded joint pose and clears stale camera colors from depth clouds. [#597](https://github.com/mrkbac/lichtblick/pull/597)
- Message-path filters now match top-level fields and accept boolean variables. Editing an unrelated variable preserves live plot history. [#593](https://github.com/mrkbac/lichtblick/pull/593)
- Live GPS tracks and positions keep updating when the data source reinitializes the Map panel. [#590](https://github.com/mrkbac/lichtblick/pull/590)
- Hidden Camera Grid tiles drop queued video after 600 frames and resume at the next keyframe, bounding memory use on long-running streams. [#602](https://github.com/mrkbac/lichtblick/pull/602)
- Changing visible GPS topics or editing a color signal preserves the other live trails. New fixes also extend the displayed trail without reprocessing its full history. [#599](https://github.com/mrkbac/lichtblick/pull/599) [#615](https://github.com/mrkbac/lichtblick/pull/615)
- Navigate Camera Grid tiles by keyboard. Use Enter to maximize or reset a tile, +/− to zoom, and the arrow keys to pan a zoomed image. [#614](https://github.com/mrkbac/lichtblick/pull/614)
- Topic Health uses a rolling median to estimate the expected rate, so ordinary timing jitter on a steady topic no longer triggers false slow-rate warnings. [#598](https://github.com/mrkbac/lichtblick/pull/598)
- Publishing immediately after editing the destination waits for the new topic and schema to take effect. [#598](https://github.com/mrkbac/lichtblick/pull/598)
- Historical stixels stay in the coordinate frame of their original scan when a sensor topic changes frames. [#606](https://github.com/mrkbac/lichtblick/pull/606)

## 2026-11-26

- Install a Foxglove file data loader extension to open its recording format through the file picker, drag and drop, or Recents. [#575](https://github.com/mrkbac/lichtblick/pull/575)
- Audio keeps its original pitch when playback speeds up or slows down. [#583](https://github.com/mrkbac/lichtblick/pull/583)
- Click overlapping tracks or features on the map to see visits grouped by topic and time, then select a visit to seek there. [#580](https://github.com/mrkbac/lichtblick/pull/580)
- Remote MCAP bundles defer read-ahead until playback needs it. For 24 synthetic 65 MB files at 50 ms round-trip latency, the reader downloaded **4 MB instead of 34 MB** by the first message. [#586](https://github.com/mrkbac/lichtblick/pull/586)
- Playback skips damaged MCAP chunks whose index points outside the file and continues with the next readable chunk. [#585](https://github.com/mrkbac/lichtblick/pull/585)
- The web viewer can load meshes relative to the URDF URL when a connected WebSocket server does not serve model assets. [#588](https://github.com/mrkbac/lichtblick/pull/588)

## 2026-11-25

- Preview attachments in a single remote MCAP. The viewer fetches only the attachment header and data range. [#568](https://github.com/mrkbac/lichtblick/pull/568)
- Render 16-bit floating-point fields in Foxglove point clouds, grids, and voxel grids. [#572](https://github.com/mrkbac/lichtblick/pull/572)
- State Transitions can draw a step line with a labeled lane for each distinct value, making it easier to see which state was active and when it changed. [#577](https://github.com/mrkbac/lichtblick/pull/577)
- Hover over a log row to mark its time in Plot and the playback timeline. Hovering elsewhere highlights the nearest log row. [#578](https://github.com/mrkbac/lichtblick/pull/578)
- Move a clip’s start and end together by dragging the trim range or nudging it with the arrow keys. [#576](https://github.com/mrkbac/lichtblick/pull/576)
- Pan the Image panel with two fingers and pinch to zoom around the cursor without zooming the browser page. [#567](https://github.com/mrkbac/lichtblick/pull/567)
- Open the data-source menu in the title bar to copy a playback link, inspect the source, or download individual files from a remote comparison. [#573](https://github.com/mrkbac/lichtblick/pull/573)

## 2026-11-24

- Hosted catalogs can include GPS tracks. Search the catalog map by area and highlight a recording’s route before opening it. [#562](https://github.com/mrkbac/lichtblick/pull/562)
- Hosted catalogs can include camera preview clips. Watch a thumbnail in the list or grid, then scrub any available camera clip in the recording details. On the HTTPS site, preview frames on non-loopback HTTP servers are still blocked. [#562](https://github.com/mrkbac/lichtblick/pull/562)
- The Digitalis Chrome proxy extension lets the HTTPS viewer open catalogs, thumbnails, layouts, and remote MCAP or ROS bag files from plain HTTP servers. The server must allow cross-origin reads. [#560](https://github.com/mrkbac/lichtblick/pull/560)
- Navigate the 3D view with a trackpad. Pan with two fingers, orbit with Alt/Option and two fingers, and pinch to zoom. [#551](https://github.com/mrkbac/lichtblick/pull/551)
- Hover over the playback timeline to preview compressed video. The thumbnail shows the nearest keyframe at or before the hovered time. [#536](https://github.com/mrkbac/lichtblick/pull/536)
- Switch the Topics sidebar to a collapsible namespace tree. Searching expands matching branches and shows the matching topics in context. [#537](https://github.com/mrkbac/lichtblick/pull/537)
- Pause playback immediately while a remote read is pending, and search topics while the recording buffers. [#535](https://github.com/mrkbac/lichtblick/pull/535)
- Camera drags over a sparse point cloud at point size 5 improved from **77–96 to 118–120 fps** in a Chrome production build on a 120 Hz MacBook. [#550](https://github.com/mrkbac/lichtblick/pull/550)
- Hidden tabs keep their panel state while the browser skips layout and painting for their contents. On the default Boreas layout at 1× playback in Chrome on a 120 Hz display, median frame time fell from **15 to 9.7 ms**. [#555](https://github.com/mrkbac/lichtblick/pull/555)
- The optional app-bar performance display shows frames per second, the longest frame in the last second, and JavaScript heap usage where available. [#553](https://github.com/mrkbac/lichtblick/pull/553)
- Editing the same layout in two browser tabs now preserves undo history from both tabs. [#546](https://github.com/mrkbac/lichtblick/pull/546)
- Teleop can stamp Joy and TwistStamped messages with data-source time for robots running on a simulation clock. [#544](https://github.com/mrkbac/lichtblick/pull/544)
- After a seek, the 3D panel can recover dynamic transforms whose last update was more than 128 seconds earlier. [#544](https://github.com/mrkbac/lichtblick/pull/544)

## 2026-11-23

- Scrolling over Plot now pans the chart. Pinch or hold Ctrl/Cmd while scrolling to zoom around the cursor. [#534](https://github.com/mrkbac/lichtblick/pull/534)
- Opening a layout link preserves same-named personal and shared layouts. Subsequent link installs can still replace the copy previously installed from a link. [#524](https://github.com/mrkbac/lichtblick/pull/524)
- Teleop and Publish restore their publishers after a Foxglove WebSocket reconnect. Pending service calls now report a closed connection when the link drops. [#530](https://github.com/mrkbac/lichtblick/pull/530)
- The desktop app validates paths when installing extensions and restricts which URLs it opens externally. [#531](https://github.com/mrkbac/lichtblick/pull/531)
- The web and desktop apps are now named **Digitalis**, with a new logo and icons. [#424](https://github.com/mrkbac/lichtblick/pull/424)
- Connect the web viewer to a Foxglove bridge over Tailscale. Sign in, select a peer, and open the connection through the browser’s WireGuard tunnel. [#423](https://github.com/mrkbac/lichtblick/pull/423)
- Color LiDAR points from a calibrated camera image. Scan trails retain their sampled colors, and you can switch cameras while paused. [#443](https://github.com/mrkbac/lichtblick/pull/443)
- Save multiple local and hosted recording catalogs. Browse their timelines, devices, datasets, and events, including sessions and episodes when the catalog provides them. [#469](https://github.com/mrkbac/lichtblick/pull/469)
- Playback follows the display refresh rate by default. In a Chrome development build on a 120 Hz MacBook, the Boreas sample went from **59.2 to 120 player updates/s**. [#508](https://github.com/mrkbac/lichtblick/pull/508)
- The Playback Performance panel distinguishes display frame rate from player updates and shows per-topic data rates, memory use, and main-thread delays. [#505](https://github.com/mrkbac/lichtblick/pull/505)
- State Transitions retains up to one million live samples per path. Downsampling one million alternating transitions for a 30-second view fell from **15.7 ms to 0.14 ms** in the panel benchmark. [#475](https://github.com/mrkbac/lichtblick/pull/475)
- The playback bar highlights the visible time range of the focused Plot or State Transitions panel. [#467](https://github.com/mrkbac/lichtblick/pull/467)
- Browse topics by namespace in panel settings and toggle visibility for a whole branch. [#468](https://github.com/mrkbac/lichtblick/pull/468)
- Raw Messages stacks old and new values and aligns their decimal points when comparing messages. [#506](https://github.com/mrkbac/lichtblick/pull/506)
- The desktop package no longer includes the macOS Quick Look extension. [#470](https://github.com/mrkbac/lichtblick/pull/470)

## 2026-11-22

- Removing a Plot series preserves the history of the others. Derived live values carry an approximation warning when recalculated from thinned data. [#453](https://github.com/mrkbac/lichtblick/pull/453)
- Imported layouts require approval before their scripts can run, including older JSON exports. The approval requirement travels with exported and synchronized layouts. [#451](https://github.com/mrkbac/lichtblick/pull/451)
- The web app loads players and infrequently used controls on demand, cutting cold-start JavaScript by **226.5 kB**. [#430](https://github.com/mrkbac/lichtblick/pull/430)
- Choose local files, URLs, catalog entries, samples, or recent MCAPs directly in the comparison picker. Mix local and remote recordings in one comparison. [#400](https://github.com/mrkbac/lichtblick/pull/400)
- Export a clip from a single remote MCAP and filter the topic list with a regular expression. [#397](https://github.com/mrkbac/lichtblick/pull/397)
- Copy a link that reopens a URL-backed recording at the current timestamp with the current layout. Shared remote comparisons also restore the recordings on each side and their time offsets. [#402](https://github.com/mrkbac/lichtblick/pull/402) · [#454](https://github.com/mrkbac/lichtblick/pull/454)
- See each topic’s share of recorded bytes and inspect its largest gaps in Data Source Info. [#396](https://github.com/mrkbac/lichtblick/pull/396)
- Read MCAPs without a usable index on demand, including unchunked recordings. Report conflicting records found during the scan. [#357](https://github.com/mrkbac/lichtblick/pull/357)
- Fetch a remote chunk and its message indexes together, and backfill topics in parallel. In the 44-topic benchmark at 50 ms network latency, median total seek time fell from **4.96 s to 3.64 s**. [#398](https://github.com/mrkbac/lichtblick/pull/398)
- Read ROS 2 SQLite bags in larger blocks and restore the latest value for each subscribed topic on seek, so panels can populate immediately. [#385](https://github.com/mrkbac/lichtblick/pull/385)
- Read only the requested ULog topics and restore values on seek. On a synthetic 500 MB PX4 log, memory after opening fell from **1,224 MB to 231 MB**. [#386](https://github.com/mrkbac/lichtblick/pull/386)
- Seek within live history without walking the entire buffer. If the receive queue overflows, preserve the latest message per topic and the latest transform per frame. [#351](https://github.com/mrkbac/lichtblick/pull/351)
- Preload around the playhead when the recording exceeds the cache budget, evicting the farthest data first. [#390](https://github.com/mrkbac/lichtblick/pull/390)
- Explain why a transform lookup failed, including whether a frame is unknown or the two frames belong to separate trees. [#395](https://github.com/mrkbac/lichtblick/pull/395)
- Keep point-cloud and laser-scan trails across the full decay window when memory is tight, and rebuild that window immediately after a seek. [#353](https://github.com/mrkbac/lichtblick/pull/353) · [#358](https://github.com/mrkbac/lichtblick/pull/358)
- Retain long GPS tracks in compact columns and draw only the detail needed at the current map scale. On a synthetic 720,000-fix track, the generated GeoJSON shrank from **271 MB to 10 MB**. [#363](https://github.com/mrkbac/lichtblick/pull/363)
- Add or edit a Plot series directly in the legend. [#381](https://github.com/mrkbac/lichtblick/pull/381)
- Inspect long arrays in Raw Messages by index range. Collapsed arrays show a summary without enumerating millions of elements. [#375](https://github.com/mrkbac/lichtblick/pull/375) · [#377](https://github.com/mrkbac/lichtblick/pull/377)
- Measure only visible log rows as the playhead moves and share repeated node and file names in memory. In headless Chromium with two million synthetic log lines, playback improved from **9.3 to 60.2 fps**. [#376](https://github.com/mrkbac/lichtblick/pull/376) · [#378](https://github.com/mrkbac/lichtblick/pull/378)
- Open a topic or field in a compatible panel from its context menu. The Add panel picker also suggests panels that match the open data. [#380](https://github.com/mrkbac/lichtblick/pull/380) · [#382](https://github.com/mrkbac/lichtblick/pull/382)
- Update one browser window without interrupting the others, then resume the workspace where it was. [#366](https://github.com/mrkbac/lichtblick/pull/366)
- Open attachments from recovered local MCAPs, including incomplete files without a final summary. [#410](https://github.com/mrkbac/lichtblick/pull/410)
- Seeking backward now looks up recorded poses without replaying earlier transforms. On a synthetic 10-minute recording with 2.4 million transforms, retaining the full transform history used **147 MB**, down from **1,171 MB** with the previous cap raised to cover the same run. [#348](https://github.com/mrkbac/lichtblick/pull/348)

## 2026-11-21

- The 3D panel now requires WebGPU on web and desktop. It reports when the device cannot provide it.
- Orbiting a synthetic scene with **30 million accumulated points** went from **13 to 112 fps** in Chrome on an M4 Max at 2958 × 1610. Point clouds, laser scans, and depth clouds use the new compute renderer. [#344](https://github.com/mrkbac/lichtblick/pull/344)

## 2026-11-20

- **Sample recordings.** Browse public datasets from the start screen or open a recording catalog by URL.
- **MCAP attachments.** Preview and download attachments from indexed local recordings. Images, video, audio, PDFs, and text have previews. Unknown binary files open in a hex view.
- **3D measurements.** Measurements stay anchored in world coordinates when the camera moves. Elevation profiles sample vertically beneath the selected line.
- Switching layouts keeps panels mounted so returning to a layout can reuse its panel state.
- Filter the log drawer by debug, info, warning, or error. Missing topics and malformed transforms now report different severities.

## 2026-11-18

- Display volumetric occupancy grids from ROS/Nav2 and Foxglove in the 3D panel.
- **Draco point clouds.** A built-in converter unpacks compressed positions, colors, and named attributes for point-cloud consumers.
- **Odometry.** Display ROS and Foxglove odometry as a pose with its position covariance ellipsoid.
- **Robot models.** Foxglove joint-state messages can drive articulated models alongside the existing ROS joint-state support.
- The Audio panel gained support for Foxglove compressed-audio messages.

## 2026-11-17

- Synchronize selected 3D layers by exact timestamp. Other layers can keep updating while the viewer waits for a matching set.
- Project a camera image onto a plane in a chosen frame.
- Turn calibrated depth images into 3D point clouds, optionally colored by a second camera.
- **Terrain.** Display GridMap messages in 3D. Grid layers can use a numeric field for elevation, with slope lighting, selectable interpolation, and visible cell borders.
- Adjust model opacity, show axes, inspect individual links, and drive the model from joint states.
- **Stack panel.** Arrange child panels in a row, column, or grid within an existing layout.
- Browse the saved undo history and click an earlier edit to restore that layout state.
- **MCAP compatibility.** Read valid chunks that omit per-message indexes by scanning their records and caching the result.
- **Boreas sample.** The default example opens a synchronized camera, LiDAR, radar, GPS, and IMU recording with a prepared layout.

## 2026-11-16

- Render Cloudini-compressed point clouds directly in the 3D panel.
- Open MessagePack and CBOR channels in MCAP, with or without a JSON schema. Message paths preserve 64-bit integers and byte arrays.
- Read Cap’n Proto channels from their embedded MCAP schemas, including unions and multi-segment messages.
- **ROS 2 QoS.** Data Source Info shows the policies offered on each recorded topic.
- **Foxglove extensions.** Load extensions built against the supported stable Foxglove API, including topic converters. The public Lichtblick extension API is checked against its pinned upstream version.
- **Command palette.** Add a panel by name or alias, search message paths, and act on a selected result from the keyboard.
- **Panel guide.** Open searchable, in-app help for a panel’s buttons and settings directly from its settings header.
- **Offline startup.** The installed web app caches its build files, including features loaded on demand. Large 3D and archive libraries stay off the initial startup path.

## 2026-11-15

- **Compare recordings.** Build each side from one or more local files, add common files to every side, and change the selection from the data-source sidebar.
- Remote MCAPs take fewer HTTP round trips to open. With 80 ms of simulated latency per request, a 112 MB file initialized in **175 ms, down from 340 ms**. A bundle of 60 × 33 MB files went from **4.98 s to 0.74 s**. [#246](https://github.com/mrkbac/lichtblick/pull/246)
- Two workers decompress MCAP chunks in parallel. In Chrome, the reader scanned a 1.1 GB Zstandard recording in **0.87 s, down from 2.74 s**. Median seek time on that file fell from **30 to 12 ms**. [#253](https://github.com/mrkbac/lichtblick/pull/253)
- Compile a CDR decoder once per schema. Decoding 31,000 marker-heavy messages from the public nuScenes sample took **75 ms**, down from **592 ms** with the preceding ES2022 reader. [#241](https://github.com/mrkbac/lichtblick/pull/241)

## 2026-11-14

- **Multi-run comparison.** Open several MCAP runs in your own layout, offset them independently, and overlay corresponding signals on one plot.
- **CSV and TSV.** Open delimited files as topics with typed fields. The reader recognizes timestamp columns and units, merges multiple files in time order, and falls back to one-second row spacing when there is no usable timestamp.
- **Multi-file MCAP recovery.** Begin playback while individual files are still being indexed. As more data becomes available, the player updates the affected range.
- **Corrupt chunks.** A decompression failure discovered during playback can be isolated to one chunk. The reader continues with readable data without restarting a whole-file scan.
- **Video seeking.** Find the keyframe and following frames in a forward read, reducing worker round trips when seeking into compressed video.
- **Model textures.** Local meshes with TIFF textures now render in both the web and desktop apps.

## 2026-11-13

- **Growing MCAPs.** Open a single local recording through a file handle and follow newly appended messages. Playback follows growth at the end and respects your position if you scrub back.

## 2026-11-12

- Open a truncated MCAP and start playback while its index rebuilds. On a 1.1 GB Zstandard recording cut off at 90%, peak process memory fell from **3.4–4.3 GB to 0.5 GB**. A full read took longer, **2.6–3.2 s** versus **1.7–1.9 s**. [Progressive playback](https://github.com/mrkbac/lichtblick/pull/221) · [#218](https://github.com/mrkbac/lichtblick/pull/218)
- **Recovered indexes.** Store rebuilt indexes in browser storage so reopening a recording can reuse the recovery work.
- Register the Lichtblick URL scheme and optionally open Foxglove links in the desktop app.

## 2026-11-11

- Grant read access to a local workspace so the web viewer can resolve package resources during playback.
- **Local model assets.** Open meshes with their accompanying materials and textures in the 3D view.
- Load an unpacked extension folder in the web app and refresh it after editing.
- **Installed web app.** Launch the PWA from supported custom protocol links.

## 2026-11-10

- Building one package at a time cut peak memory for a cold package build from **about 10 GB to 4.1 GB**. Build time on the test machine went from **11.8 to 12.7 s**. [#213](https://github.com/mrkbac/lichtblick/pull/213)

## 2026-11-08

- Move a panel into another browser window or keep it visible in Picture-in-Picture.
- **Monitor workspaces.** Save and restore a multi-window arrangement for a layout.
- **Split tabs.** Stacking panels creates a Tab panel whose contents can themselves be split or nested.
- **Recording catalog.** Browse saved live sessions in list, grid, or map view, preview their camera and GPS data, and filter them by source machine.
- **3D maps.** MapLibre draws the map directly in the 3D scene. Fixes without a frame now anchor correctly.
- **Attitude gauges.** Show roll or pitch as an inclinometer.
- Edit Markdown directly in the panel with live styling.

## 2026-11-07

- **Live MCAP recording.** Record subscribed Foxglove WebSocket traffic to browser storage. A disk budget rotates older recordings as new ones arrive.
- **History download.** Save a snapshot of the current live buffer as MCAP, including retained values for infrequently published topics.
- **Saved sessions.** Reopen recordings from the start screen and identify which machine supplied each session.
- **Live plots.** Hold the Y range steady as the time window slides. The legend reports the plotted value for averaged or derived series, and timestamps can be displayed relative to now.
- **Watch.** Expand a message as a field tree, pull a nested field into its own row, or plot all fields beneath a selected message.

## 2026-11-06

- **Live rewind.** Pause a Foxglove WebSocket stream, scrub through recent subscribed messages, and return to live while reception continues. Set both a history duration and a memory budget.
- **Plain WebSocket connections.** An optional Chrome extension lets the hosted HTTPS viewer connect to a reachable robot serving plain WebSocket.
- **Frequency analysis.** Switch Plot to an FFT spectrum to find dominant frequencies, or use a histogram to inspect the distribution of sampled values.
- Save a chart as PNG, export only the visible time interval as CSV, or copy all series values at the cursor for a spreadsheet.
- Redrawing ten receive-time series with a million points each took **47 ms, down from 255 ms**, in the plot benchmark. Retained memory fell from **2,106 MB to 414 MB**. [#88](https://github.com/mrkbac/lichtblick/pull/88)
- **Frame measurement.** Pick two frames in 3D or Transform Tree to read their relative translation, distance, and rotation. Both panels share the selection.
- **Manual calibration.** Edit a frame offset or its resulting pose and nudge it in fine increments. The transform adjustment carries across the 3D and Image views.
- **Camera Grid.** Play compressed video, overlay image annotations, and link pan and zoom across cameras.
- **Video codecs.** Added AV1 and VP9 playback for compressed-video messages.
- **Raw and depth images.** Decode NV12, NV21, and planar YUV420 images, plus PNG- and RVL-compressed ROS depth images.
- **Audio.** A dedicated panel plays recorded audio and displays its waveform.
- **Teleop.** Combine keyboard, gamepad, and on-screen controls. Publish raw Joy messages or velocity commands, with configurable axes and stop controls.
- **Layout templates.** Starter layouts choose compatible topics by schema when a recording opens.
- **Layout editing.** Undo or redo changes and reopen a closed panel. Split junctions can be dragged in two dimensions.

## 2026-11-05

- **3D measurement tools.** Pick points to measure distance, angle, area, or height. Trace a path for segment lengths or an elevation profile.
- **Timeline preview.** Hover over the playback bar to see a camera thumbnail before seeking.
- **State Transitions.** Enter a condition and step between the intervals where it matches.
- **Watch panel.** Monitor several message paths in one table, with units, precision, and a sparkline for each field.

## 2026-11-04

- **MCAP clip export.** Mark a time range, select or rename topics, keep every Nth message, and write a new recording with optional compression.
- **Camera Grid.** Display several camera feeds together in a single panel.
- **Topic Health.** Compare observed and expected rates, inspect time since the last message, and sort slow or stale topics to the top.
- **Log.** Search messages from multiple topics across a recording and seek from the severity timeline.
- **Diagnostics.** Inspect status history over time and combine diagnostic topics in one view.
- **Plot.** Pair two fields in an XY series, use a secondary Y axis, box-zoom into a region, and calculate statistics for a selected range.
- **Parameters.** Browse a searchable namespace tree, edit values with type-specific controls, and take parameter snapshots.
- **Publish and Call Service.** Compose structured messages with form controls, save presets, repeat a publication, and inspect service-call history.
- **Indicator.** Configure sounds and browser notifications when a value enters a rule’s matching range.
- **Notes panel.** Keep Markdown instructions, links, and clickable checklists with a layout.
- **Shared layouts.** Connect an organization API to sign in and share layouts with teams that have the appropriate permissions.
- **Command palette.** Open the palette with Ctrl/Cmd+K and find actions from the keyboard.

## 2026-11-03

- **Start page.** Open recent sources and browse a recording folder from one screen.
- **Catalog map.** Find a recording by where it was captured.
- Play a short looping clip in the catalog to identify a recording before opening it.

## 2026-11-02

- **Local recording catalog.** Pick a folder of MCAP files and search its recordings from inside the app.
- **Point clouds.** Draw points as 3D cubes.
- **Web startup.** Load large libraries for 3D, tables, and syntax highlighting on demand.

## 2026-11-01

- **Offline web app.** Install the viewer as a PWA. After a reload it can reopen the previous local file when permission is available.
- **Raw Messages.** Step to the previous or next message on a selected topic.
- **Transform Tree.** Inspect the frame hierarchy in a dedicated panel.
- The Map panel moved to MapLibre, and map layers can also be displayed in the 3D scene.
- **Teleop inputs.** Drive the panel with a joystick, keyboard, or gamepad.

## 2026-10-31

- **Recording inspection.** Examine byte counts, timing jitter, duplicate timestamps, and the longest interval between messages for each topic.
- **Remote playback control.** Play, pause, seek, and change speed on Foxglove WebSocket servers that advertise the capability.
- **Message paths.** Modifier autocomplete, typed results, and input validation make field expressions easier to enter and check.
