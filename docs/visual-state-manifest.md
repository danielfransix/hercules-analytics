# Visual state manifest

Step 13 release checklist for Hercules Analytics. The two design canvases contain the same 141 named screen variants, for 282 frames total. Each row links to both references.

- [Light screen designs](lunagraph://canvas/01a2a075-069f-79f3-882a-4357d7463971)
- [Dark screen designs](lunagraph://canvas/01a2a2df-1abf-7c40-8b14-58fef0e7d0af)

## Coverage

| Flow | Design variants per theme | With responsive evidence in both themes | Responsive evidence pending |
| --- | ---: | ---: | ---: |
| UF1 · Review account performance | 56 | 2 | 54 |
| UF2 · Investigate trading activity | 26 | 8 | 18 |
| UF3 · Review and record notes | 13 | 2 | 11 |
| UF4 · Inspect Hercules execution | 21 | 2 | 19 |
| UF5 · Connect and manage accounts | 25 | 1 | 24 |
| **Total** | **141** | **15** | **126** |

**Visual comparison and variant acceptance are pending for all 141 variants.** The Responsive column records packaged-app checks of the viewport, theme, and document width for the named state. Visual parity, interactions, and the reference's data conditions require separate checks.

Lunagraph inventory captured on 2026-12-24 with the selector `[name*=" / "][style.width=1440]`. An independent name-only query returned the same frames in both themes. Pairing uses the full frame name and verifies that each name and ID is unique on its canvas.

## Packaged-app evidence

The local report `.runtime/visual-qa/verified/results.json` records 288 checks across 16 cases, nine widths and two themes. It reports zero failures. The tested widths were 360, 390, 540, 768, 840, 1024, 1280, 1440 and 1600 px. The report and its PNG captures are local QA artifacts. Its SHA-256 is `177d29ab23588a7180bbebd349014191e335fcd44a664522ea7211e88e02113c`.

Evidence keys in the tables are the report's case names. The audit opened `position` from the closed-positions API results, and the `order` desktop screenshot shows the Filled status. The `no-ledger` screenshots show the missing-source message in both themes. The synthetic fixture omits the Choose a source action, so the live action still needs verification.

The report's `run-detail` case displayed a different failed run from the designed examples. The onboarding, Scope options and calendar captures have no matching result entries for an exact named variant. These captures are available as supporting evidence.

To complete the release checklist, reproduce each named state on a packaged build with suitable fixtures or MT5 test data. Capture both themes, compare the visible state against its linked frames, verify the available actions and recovery paths, and record the build, fixture, screenshots and result. Keep a state pending while any of its evidence is missing.

## UF1 · Review account performance

| Screen variant | Light | Dark | Responsive |
| --- | --- | --- | --- |
| UF1 / 01 Account overview | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-519ttCesBE2LwcMOT63TJ) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-iUAfokQl_lUpFY9jPRMh-) | `overview` |
| UF1 / 03 Symbol detail / EURUSD | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-GaHuvKvnypbwuh3W6Yq3c) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-jdcRSc9ZEhfz8oAU6YJss) | Pending |
| UF1 / 04 Session detail / London | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-sA6q0lOdgpIHJGryj74kt) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-vchlh0RLdcmETi_fEIimC) | Pending |
| UF1 / 05 Day detail / Dec 22 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-am8W_YLrzKylF_WZoKXLq) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-2uaSUe-RFAoe7Pl3Gwz5J) | Pending |
| UF1 / 02 Compare accounts | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-qCH6YB-9K2V-Qs2iDnlVP) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-D0RVbwk6uPnAYhV2Oveon) | `compare` |
| UF1 / 02 Compare accounts / Edit accounts | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-KTA9QM6V0s2M9kBhV-l0b) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-pIVr-gRoI9in7j9RwjxL9) | Pending |
| UF1 / 02 Compare accounts / Open Atlas Demo | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-MiaJtlA7jofhcPLfmPbow) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-vC_XgN78prwiV1GVXIaw_) | Pending |
| UF1 / 06 Losing positions / All losing positions | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-rR1hpUINtijjStCikl-l5) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-29wF6AYPLuF3E3x8-gFEP) | Pending |
| UF1 / 06 Losing positions / Previously in profit | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-jdWG0B8skiJuLAGBymclo) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-n2qFQEugYaWvLJRnS5oAY) | Pending |
| UF1 / 01 Account overview / All sections collapsed | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-IbMPozdLyj5C3O8onsDI0) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-4UiBjR_dybrBAZKMSomsS) | Pending |
| UF1 / 01 Account overview / Summary only | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-xjwVzSSR2swysrq2KcPgh) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-Ojtm6Li7q1Rg5aWl26hUU) | Pending |
| UF1 / 01 Account overview / Custom date range | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-3n8E2e6eDf03hqG-B8up1) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-KEc3PxSjG_iFqynm6kOF7) | Pending |
| UF1 / 01 Account overview / Compare timeframes | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-XLnO-xuqW9UBaKLgGLNii) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-jSeYv5Xyw3zf_QKWdEulc) | Pending |
| UF1 / 01 Account overview / Refresh failed | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-trTrpzQYzPnRxhc5jv62Z) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-92mVqHCVwTimDF0fXpcyQ) | Pending |
| UF1 / 01 Account overview / No account connected | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-vtgxs1gW89QCJssNPA8-0) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-rEGB_WVjx3fIdJgCuEpqJ) | Pending |
| UF1 / 01 Account overview / No closed positions | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-Huzv8okg-J-LE08ZeYgwD) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-L61DMzxJGbd58rJOAT6eK) | Pending |
| UF1 / 02 Compare accounts / Partial history | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-EbtAkmwmn7Gpeuld28ZOk) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-I5vsx__TcfhY5b0yiI1Wh) | Pending |
| UF1 / 02 Compare accounts / Shared dates | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-dlcs6nygFrlDJGw4kTeow) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-hF5i_5ORPmA1O0DFezqJO) | Pending |
| UF1 / 03 Symbol detail / EURUSD / No closed positions | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-3THM3Ekpey5cpR-TPxqPP) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-kLljZc5VEKp0Uy3O5fv7v) | Pending |
| UF1 / 05 Day detail / Dec 22 / Confirm clearing note | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-muXUiAsEjHwmZmrfub5VE) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-QCT3fdCeqG9hgBXuE08U3) | Pending |
| UF1 / 05 Day detail / Dec 22 / Draft restored | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-A3K8btbteNPYI1prMAqJl) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-ct_-M-NhXt09oXMrecioC) | Pending |
| UF1 / 06 Losing positions / Never observed in profit | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-xrw1j49uzl3Ki1F8Owaz4) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-vhZqjVd5FepIQg3PpauMH) | Pending |
| UF1 / 06 Losing positions / Insufficient quote history | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-caRI3H9cW_GJ7utEgmuRS) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-bccP1J-mHRg6fTmHILZtZ) | Pending |
| UF1 / 06 Losing positions / Giveback · $0–$100 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-1Y5uLzzNnXHFCp3DF87AM) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-_7OI4XgA0NPzscMNNxkPO) | Pending |
| UF1 / 06 Losing positions / Giveback · $100–$250 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-RAe0zv4c8eGk3TZO3P-ln) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-zdiW-JrTw871f-0DYXqVx) | Pending |
| UF1 / 06 Losing positions / Giveback · Over $250 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-cRXZHlFTEW92swH-A62v3) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-wUFpKK90gDknCdcTf6fr3) | Pending |
| UF1 / 06 Losing positions / Time in profit · Under 15 min | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html--Hm2eyXK8GyAtkY7bFcL9) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-tT78Jlxjs9HWx40pSlF7E) | Pending |
| UF1 / 06 Losing positions / Time in profit · 15–60 min | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-WluTOfxgwhXD1Idns2bw7) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-YP5WtHZsOaADI4sOR21_-) | Pending |
| UF1 / 06 Losing positions / Time in profit · Over 60 min | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-JKnY9eI8T75o3UQIAdMUk) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-U9vw_imQmtM1EFfjNXb2q) | Pending |
| UF1 / 06 Drill-down / Net P&L by trading day | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-OCV8b3tkNIc6dDD4_w-ZT) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-YxHLl_aM3FjpexXU1LA-D) | Pending |
| UF1 / 06 Drill-down / Daily max drawdown | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-GZKq3QkoUrOh3V2JC7cjD) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-UMfoxUqRsgwfKyhTY-Ptk) | Pending |
| UF1 / 03 EURUSD detail / Entry hour table | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-4s8RPADwq2omA99PTXHYY) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-5IwssNfjs9EIBPQL9abeX) | Pending |
| UF1 / 06 Drill-down / Closed EURUSD positions | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-W8vJ0P5QPBTy-_H20BP7T) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-2jwb_dqwa6EkYCan1f7FP) | Pending |
| UF1 / 06 Drill-down / Closed London positions | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-xNfNfAivyOBy4XEULqt8k) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-2HMCI1IBy-blPjDpyzOPF) | Pending |
| UF1 / 06 Drill-down / Positions closed on Dec 22 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-Xa3haIP684ZZje5VAyHbk) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-sPXv4kvT5pqFXVPzdEc8w) | Pending |
| UF1 / 06 Drill-down / Rapid re-entry · XAUUSD | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-_A5qovGmwF-yoxROHJU1A) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-eicXBJ4-RHE4Rort3Vg6e) | Pending |
| UF1 / 06 Drill-down / Closed positions by holding time | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-k4rqXkNa3yrX-BUBwvanp) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-PvWKbxV9jT08nQi0UVCVu) | Pending |
| UF1 / 06 Drill-down / Closed positions by size | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-eE-o5KSrHNoBKbD4eYoaU) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-CBzQU9hDnp0NYw-t27u-H) | Pending |
| UF1 / 06 Drill-down / Closed positions by net P&L | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-a5vrnoVP6DqoVBq9XiVLv) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-Hbz93p8ECINbfPDd6YaSs) | Pending |
| UF1 / 06 Detail / #763188 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-yLl6TX67jMU4CxA0jmO3B) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-L4qnG56Upb7bfBXfnVaCK) | Pending |
| UF1 / 06 Detail / #763241 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-H0l0lyHCJmhANzUg840mf) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-zp5JLaCWUm_1Mr8oxak6Z) | Pending |
| UF1 / 06 Detail / XAUUSD | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-APMEvsCqO8i432AvKQh4W) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-1SsnCh1J3MH8xe2P0bE_e) | Pending |
| UF1 / 06 Detail / GBPUSD | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-5LzD75JTD8s0Oirggz4rO) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-NJ9AIicBnf8DWsc98mnyG) | Pending |
| UF1 / 06 Detail / USDJPY | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-PekCtqS8IQDUvbzNrF4n5) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-Hc1BOSouZgnwWoyKdE73k) | Pending |
| UF1 / 06 Detail / New York | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-R8gxaPI-HlP_bPfr77yrB) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-ewA1DbKa-RbjzzL-mlrtn) | Pending |
| UF1 / 06 Detail / Asia | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-UZzAzjypSmDn9dYCkk-aQ) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-X90rY109yGUIES7kmDCmu) | Pending |
| UF1 / 06 Detail / Wed, Dec 16 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-fT7pKn5Q7J1w7cNRoIHM-) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-KxCrFiTWONxevNM6mXJz0) | Pending |
| UF1 / 06 Detail / Thu, Dec 17 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-ZNfzmCjfSBd9bXbhrp34x) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-HIOqdoq6n1KWzezNi91AO) | Pending |
| UF1 / 06 Detail / Fri, Dec 18 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-YkXOV0aQg7HmdD3zUZDcB) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-NZauRgYZ0RTqQeYBJtIv7) | Pending |
| UF1 / 06 Detail / Mon, Dec 21 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-hsE3ts14gGCW3kot2_G_y) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-3ETQ95KkEa5y7K8U_RImB) | Pending |
| UF1 / 06 Detail / Buy | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-ESVI4oH2vt257o4MQGaaN) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-pg2fhqsqkaRQyUgPde4fN) | Pending |
| UF1 / 06 Detail / Sell | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-I6NXFBDefgItJ5jEA1jx3) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-U-9LJAUoO7OBwytR0Ognb) | Pending |
| UF1 / 06 Detail / 00:00–05:59 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-ZCGn0C8Sf69NA40VrTYoA) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-LXTHd4gY5xxD33YVCscKF) | Pending |
| UF1 / 06 Detail / 06:00–11:59 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-CzSOI5njbhPlcmF3BBamL) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-frca6PF3pJYR5tDMVDBVq) | Pending |
| UF1 / 06 Detail / 12:00–17:59 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-9WBEtWmUgKD4roSeZLdVO) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-iSkv8SgVJFseY97W5rw7Y) | Pending |
| UF1 / 06 Detail / 18:00–23:59 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-nOp5yu5wHO1V-MuNdcFTC) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-6-D8Ah6lqiC9yxTH-R_oq) | Pending |

## UF2 · Investigate trading activity

| Screen variant | Light | Dark | Responsive |
| --- | --- | --- | --- |
| UF2 / 01 Trading Activity / Closed positions | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999126921-62844-wqor) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-_xKS6sfDFYRbm71jrnAuZ) | `closed` |
| UF2 / 02 Position detail / Closed position | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999113693-62804-wc22) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-4rKCfYw00tLleyZ_eBrmw) | `position` |
| UF2 / 01 Trading Activity / Open positions | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999126921-62846-kc7a) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-neFSc55LB-XMrpad7n3O-) | `open` |
| UF2 / 02 Position detail / Open position with quote history | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-RLRMh0BRorPVGl6e8ROPg) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-W3Jy7sZhO5cI1NeSYPcT8) | Pending |
| UF2 / 01 Trading Activity / Orders | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999126921-62847-etbl) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-1J84wpRRP-HUlaRfzqsFE) | `orders` |
| UF2 / 03 Order detail / Filled | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999130568-62854-2v1g) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-U1gQmwoudFANvY1MFzFQ4) | `order` |
| UF2 / 01 Trading Activity / Deals | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999126921-62848-4osw) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html--kT35S5kpY3tgXWzmCFpg) | `deals` |
| UF2 / 01 Trading Activity / Deal #904831 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-cuS5vFEXAubEOi7texiFg) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-SKFymObwF99K7V_kX4SK3) | Pending |
| UF2 / 01 Trading Activity / Daily | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999126921-62849-xozd) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-gP64nCIw6WUbFoW3BYiTY) | `daily` |
| UF2 / 01 Trading Activity / Monthly | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999126921-62850-151n) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-yCwy7hzcNvYwC4UH7dxSW) | `monthly` |
| UF2 / 01 Trading Activity / Closed positions — XAUUSD | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-vNApt7c6zQ4cRnzzk1vif) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-oKS75Ru5yZF-ykp-hSN4x) | Pending |
| UF2 / 01 Trading Activity / Linked loss cohort | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999126921-62845-ae1j) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-dIJxT7FUPXvvV_EeCeP5-) | Pending |
| UF2 / 01 Trading Activity / Orders for Position #763475 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-8swxB3x3XtCCIWimkE7jl) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-9eQc9pP1UUmI8xCCTylpF) | Pending |
| UF2 / 01 Trading Activity / Deal #904906 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-A_WXEMXiMlzJBAsNu15el) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-smjatRzPSYDW31ke4EDTx) | Pending |
| UF2 / 01 Trading Activity / Deal #904929 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-zneST67gocy2gn2nlS23k) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-7v3UrWc40NnJ30fpgZIbN) | Pending |
| UF2 / 01 Trading Activity / No matches | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999126921-62851-6c4v) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-seug4wcOehytouB_QZdD-) | Pending |
| UF2 / 01 Trading Activity / No open positions | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999126921-62852-v7pm) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-CUBByjtFIAS1O66IHdXPg) | Pending |
| UF2 / 01 Trading Activity / Missing deal history | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999126921-62853-fht0) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-mTpPpUjIXZlStXNxPCKN0) | Pending |
| UF2 / 02 Position detail / Open position with quote gaps | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999420731-65851-ayyv) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-A7q4c-Q76IVbHsknDF45A) | Pending |
| UF2 / 02 Position detail / Compare timeframes | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999420731-65852-51sz) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-zr9q7Vo3BirSXVfJgJHm-) | Pending |
| UF2 / 02 Position detail / News search complete | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999532747-66000-1kkq) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-NY7ohv-nbjSVRw_pbiyRE) | Pending |
| UF2 / 02 Position detail / Confirm clear trade note | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-aIYwz1D25XZMyyF-bFGkK) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-nPZYVVN7T1vS2mRdMXa20) | Pending |
| UF2 / 03 Order detail / Pending snapshot | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999389894-65848-py3c) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-G8gzkBdPDtO1RehDxdG3B) | Pending |
| UF2 / 03 Order detail / Canceled without fills | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999130568-62855-8ybd) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-gp5LXUUAOV5oQemTY8I29) | Pending |
| UF2 / 03 Order detail / Partial close #887487 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015259347-77148-l5jz) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-rsu_bg1Xb9ypeMy6IyDcg) | Pending |
| UF2 / 03 Order detail / Final close #887510 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015259347-77149-syrl) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-E_cjpYcBkTWMJdBhURsTs) | Pending |

## UF3 · Review and record notes

| Screen variant | Light | Dark | Responsive |
| --- | --- | --- | --- |
| UF3 / 01 Journal / Day | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999154721-62856-aw7g) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-6BkJBoqTitdc7eDgykcm1) | `journal` |
| UF3 / 02 Journal / Week | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999237786-63816-sla0) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-fYcMjaAm0ARGApVSU5CFT) | `journal-week` |
| UF3 / 03 Journal / Month | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999237791-63952-9mki) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-G2KjA2c8MiZsVLbkIEK7H) | Pending |
| UF3 / 02 Journal / Week / Trading activity | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015324869-77162-ezlk) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-RCQOL-atyHrI797tcF8EG) | Pending |
| UF3 / 03 Journal / Month / Trading activity | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015324870-77180-tkld) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-5r9b9J8HmUbP8ZUqVo5Jo) | Pending |
| UF3 / 04 Journal / Trade Log | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999237794-64097-1dux) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-idTHZFtyaJRHT0L1DMpc5) | Pending |
| UF3 / 04 Journal / Trade Log / Position #763439 note | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015661424-77265-i062) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-hx4dVwURDQyR-S-SwqTmX) | Pending |
| UF3 / 01 Journal / Day / Change date | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015661424-77249-qb01) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-7xrJ3l3sbh4kxDYym1ZNE) | Pending |
| UF3 / 01 Journal / Day / Preview note | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015661424-77257-ztll) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-E4V-T0Rj8eGC6nxdmSdGk) | Pending |
| UF3 / 01 Journal / Day / Autosave failed | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999299746-65172-mp5k) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-fh2UY47ZSq5Wzww4L-3nq) | Pending |
| UF3 / 01 Journal / Day / Confirm clear | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999299748-65490-jy4r) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-0eZ-oVHwZ8mtO5mWIT8Lu) | Pending |
| UF3 / 04 Journal / Trade Log / No results | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999299751-65802-6411) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-RGkvU1WogFS2gjoPRUdv7) | Pending |
| UF3 / 04 Journal / Trade Log / Confirm note deletion | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-AIf4jkGOns0HODPbOWqzC) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-0qu_RsG0sDDm7K2TwRsIk) | Pending |

## UF4 · Inspect Hercules execution

| Screen variant | Light | Dark | Responsive |
| --- | --- | --- | --- |
| UF4 / 01 Hercules Runs | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999168791-62974-nyi0) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-IbyR4MMOfEmFzDJTeuzF9) | `runs` |
| UF4 / 02 Run detail | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999165063-62973-vwj5) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-L0aTvT0OnItLDu0Wq9YK3) | Pending |
| UF4 / 02 Run detail / Config snapshot | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-Qrt7J6yHmztvkD0umeW_4) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-qrm5-rgXgwQCzlratsIp4) | Pending |
| UF4 / 02 Run detail / run-1222-1030 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015074194-75366-i5pz) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-AkfaiUGu_tsdBraUlQhgb) | Pending |
| UF4 / 02 Run detail / run-1222-1030 / Amendment snapshot | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015094160-75415-4v9m) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-BqIO38RGytIl9eHxS5pAg) | Pending |
| UF4 / 02 Run detail / MT5 records / Order #18276495 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015235964-76769-zmak) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-hpDeo0_vjB91_qeY_NKe2) | Pending |
| UF4 / 02 Run detail / MT5 records / Deal #63084129 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015235964-76774-ptoe) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-1dcTOji9f0Tj9wsmwsRSt) | Pending |
| UF4 / 02 Run detail / MT5 records / Position #22409317 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015235964-76779-19ia) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-nN_mYTcgT2iSx--BiuTg_) | Pending |
| UF4 / 02 Run detail / MT5 records / Unlinked order #18276501 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015235964-76784-46v1) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-o36Azlv7JP2IGuHISHTvT) | Pending |
| UF4 / 01 Hercules Runs / Running with partial results | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999264560-64635-e1a9) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-G2LrWPNNbXDTuC3YZqtaj) | Pending |
| UF4 / 01 Hercules Runs / No matching runs | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999264560-64672-s0jd) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-2UeUHS3PF5ltB3O-leSXD) | Pending |
| UF4 / 01 Hercules Runs / Logs unavailable | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999264560-64698-7x9a) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-AMdiXrcghxUtg-d0r9UHg) | Pending |
| UF4 / 01 Hercules Runs / Recover log source | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015100343-75587-x6k2) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-2xwxT0J92B23UrIvGOuBi) | Pending |
| UF4 / 01 Hercules Runs / No source connected | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-Ia5xqT-xyXEeGNWia9-0X) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-WfDgahN5AXTaOeTmD4WFI) | `no-ledger` |
| UF4 / 02 Run detail / Running with partial logs | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015094160-75420-ydb1) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-5euxJTXQQp4EjJaXDmlH9) | Pending |
| UF4 / 02 Run detail / Failed terminal connection | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015094161-75425-1soj) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-aa5EZLcXOSPct7pT5-T2R) | Pending |
| UF4 / 02 Run detail / Incomplete inferred session | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015094161-75430-bhkg) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-__Uc-OC_8oAWK2Q3lTjtN) | Pending |
| UF4 / 02 Run detail / run-1221-1411 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015342189-77198-g1c2) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-LSpA8LpQKzsYFH-T5tITa) | Pending |
| UF4 / 02 Run detail / run-1218-0902 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015342189-77203-esqh) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-8AlLOJr-czIIwrUo4B8eX) | Pending |
| UF4 / 02 Run detail / run-1217-0918 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015342189-77208-xwd9) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-4uB6sPD-bKDLQHvUE-jBH) | Pending |
| UF4 / 02 Run detail / run-1216-0912 | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015342189-77213-bpn8) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-ntB-TgTipe7ubpJztie99) | Pending |

## UF5 · Connect and manage accounts

| Screen variant | Light | Dark | Responsive |
| --- | --- | --- | --- |
| UF5 / 01 Connect account / Choose source | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999173010-63291-z8t2) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-4PzdGOjaD5u4H4ZBTuZY_) | Pending |
| UF5 / 03 Connect account / Confirm source | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999254734-64378-sz2g) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html--Zegf95FR2drv9deH0ka4) | Pending |
| UF5 / 04 Connect account / Importing history | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999254734-64437-3giv) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-jVbRhmaUPH-RrLR_UKwh0) | Pending |
| UF5 / 05 Connect account / Ready | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999254735-64484-0tbr) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-o_w96GUWygsBj_B2AeQtK) | Pending |
| UF5 / 02 Connect account / Add an account | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999254733-64324-iiry) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-T767Y62D6wEbSKt78BhrA) | Pending |
| UF5 / 06 Settings | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999189994-63549-p5t2) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-6_23FEI8N8j3yDs4j8YgC) | `settings` |
| UF5 / 06 Settings / Accounts / Edit account | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999189994-63554-wfs9) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-sYsBeIrqzLNJ6mIrE4M0q) | Pending |
| UF5 / 06 Settings / Accounts / Choose account | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999189995-63569-e1s6) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-qBfpIZpEVtXyGWodNSZVR) | Pending |
| UF5 / 06 Settings / Accounts / Atlas Demo active | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-DplTx2NRrXAZrTEW75I4l) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-Qf6xFJu1tr_HOeTGYPapG) | Pending |
| UF5 / 06 Settings / Accounts / Archived history | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1798015041235-75078-yh2b) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-o2_QzDSyjoQh2R3e_IyaF) | Pending |
| UF5 / 06 Settings / Accounts / Remove Atlas Demo | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-rxBffTyHtwm_eWnq_g-ql) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-ZIbee1NYei73FeLDKwt8S) | Pending |
| UF5 / 06 Settings / Accounts / Atlas Demo removed | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-FQy5vg7AG4-JTIqUqMC_G) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-lLaDmlwQD7jazj6uBC7FO) | Pending |
| UF5 / 06 Settings / Trading sessions / Edit session | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999189995-63574-31mx) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-EkdoiYh-wE39Xbmmt2Ng7) | Pending |
| UF5 / 06 Settings / Trading sessions / Add session | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-ISOhP9lGc3vMKfvFNOwXs) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-YyDk6JKRVtAYWbKwngTby) | Pending |
| UF5 / 06 Settings / Trading sessions / Sydney added | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-kM7dBwh2zkiLf63hgYA5a) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-bne9KORS8_bKFu3diZjkq) | Pending |
| UF5 / 02 Connect account / Add an account / Login failed | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999293823-64992-8fsj) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-AZl2M0BZUTLvO9j_mcArV) | Pending |
| UF5 / 02 Connect account / Add an account / Terminal unavailable | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999293824-65052-outp) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-6xa2nTtpzmZ-1YDlEQr7y) | Pending |
| UF5 / 02 Connect account / Add an account / No installed terminals | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-uz4nL6wwzOd5dMOSlvn4h) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-f9dLxUFCdv7UA3MNxf7WZ) | Pending |
| UF5 / 04 Connect account / Importing history / Failed | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999293824-65112-95he) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-NXnpmAlruhFYxs1cI64is) | Pending |
| UF5 / 06 Settings / Saved | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-pqKmJ1CM2_O3SUIBFodZQ) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-0T-sqxjrL_WJUChsS3tYy) | Pending |
| UF5 / 06 Settings / Accounts / Edit Atlas Demo | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-fqHNvahgQjtD-A-Kmcinz) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-x0Xpoe7idTFmlkTSPxnim) | Pending |
| UF5 / 06 Settings / Accounts / Remove connection | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999189994-63559-hq7o) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-FUuSpWXnHpfz9kN1lSL6J) | Pending |
| UF5 / 06 Settings / Accounts / Remove connection / Failed | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/el-1797999189994-63564-oso3) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-PqS9xhxwOP45ofY9tn4o6) | Pending |
| UF5 / 06 Settings / Trading sessions / Edit Asia | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-CGWg6X8kY-xTeAPR5f-Gs) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-PHP7mFbFz2e4ewI8WaQRV) | Pending |
| UF5 / 06 Settings / Trading sessions / Edit New York | [Light](lunagraph://element/01a2a075-069f-79f3-882a-4357d7463971/html-tpgG0Dd-YeR84W_7H2civ) | [Dark](lunagraph://element/01a2a2df-1abf-7c40-8b14-58fef0e7d0af/html-dH7M2HESKBe_w3gDUlVtQ) | Pending |

