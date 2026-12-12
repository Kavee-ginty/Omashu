# Reference theme restoration

User request: restore the source Figma colours/type and use the first sidebar on Page1. This work is isolated on task/T30-reference-theme and does not modify the parent conversation's checkout or its T29 sidebar positioning work.

Verified directly through the Figma connector, file f9MrL8bFDSuc22FbdZBIHY:

- Page1 /130:2, Ink pill menu: ink900 background, white text, lime active pill/action, white6% navigation group;20px padding,24px outer radius,20px group radius,44px navigation rows,48px action,999px pills.
- Foundations /9:8 and9:157: primary ink #0D0E10, white #FFFFFF, off-white #EEEEE8, borders #DCDCD3, muted text #4B4C49, lime #D4FF3A and soft lime #E2F69A. Mint300 exists as a secondary primitive; forest-green #1E6A49 is not the reference sidebar's primary colour.
- Foundations /9:360: Funnel Display600 for headings/wordmarks; Funnel Sans400 body16/22 and600 buttons14/17; Geist Mono400 labels12/16. Existing Google Fonts imports already supply these families.

The later repository instruction prescribing mint700/forest green was explicitly replaced in this isolated branch's AGENTS.md and UI_GUIDE.md to reflect the user's latest source-of-truth correction. Existing mint utility name remains a compatibility alias to ink; primary actions explicitly use lime/ink. Green UI tints are normalised to reference neutral colours. Public warehouse SVG artwork and worker illustration colours are retained.

DailyNavigation reuses the existing Omashu logo, Lucide icons, role labels, grouping, callbacks and account-switch action. It adopts the Ink pill menu's visual structure without copying Reachwise branding or marketing actions. Application behaviour, data, simulation decisions and backend code are unchanged.

Local preview: http://127.0.0.1:5193 . The local browser surface is unavailable in this side conversation, so visual browser verification is pending. No native browser is controlled to avoid interrupting the main conversation. Automated frontend suite162 tests passed, and the final production build passed after the palette correction; no backend tests are needed for styling-only work.

No deployment, merge, push or cross-thread message has been performed. Main-thread integration requires coordination because both tasks style evaluator.css. The palette-only diff should be applied while preserving T29 geometry rules.

Follow-up: restored WarehouseScene.tsx and WarehousePlan.tsx exactly to their original versions so road colours remain independent of the application theme. Restored the original warehouse background, removed the colour migration script, top-aligned navigation, and applied the Ink pill menu colours to evaluator settings and form controls. The latest frontend test/build command completed successfully. Sidebar geometry remains owned by T29.

Main-chat integration: the authorized handoff is now integrated locally with T29/T32 at http://127.0.0.1:5191/. Preserved full-height sidebar, independently scrolling content, pinned playback footer, headerless navigation beside settings, camera Fit, simulation logic and warehouse artwork. Native Edge verified the loaded evaluator theme and pinned footer; daily-role navigation retains the source handoff styling. Combined frontend tests: 166 passed; production build passed. No deployment or merge.
