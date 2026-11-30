// ThemeCAD theme module for Markdown2.
// Open in https://pcad.cognotik.com/ or solve directly with:
//   node .themecad/themecad.mjs solve theme.themecad.js --strict --json
export default {
  project: 'Markdown2',

  output: {
    css: 'apps/pwa/src/tokens.css',
    manifest: 'apps/pwa/src/themes.js',
    prefix: 'color-',
    format: 'oklch',
    scope: ':root',
    switchMode: ['media', 'attribute'],
    defaultTheme: 'light',
    fallback: false,
  },

  pcad: `# Markdown2 — Ink & Vellum editorial palette + extensible theme collection
space oklab
units none deg
gamut srgb

# ---- variables ----------------------------------------------------------
var surface1StepL   =  0.056 locked   # L(surface1) - L(canvas): chrome panels
var surface2StepL   =  0.025 locked   # L(surface2) - L(canvas): hover & secondary surfaces
var paperStepL      =  0.072 locked   # L(paper) - L(canvas): the document page
var codeStepL       =  0.032 locked   # L(codeBg) - L(canvas): inline & block code
var surface1C       =  0.011 locked   # surface1 chroma
var surface2C       =  0.014 locked   # surface2 chroma
var paperC          =  0.007 locked   # paper chroma
var codeC           =  0.014 locked   # codeBg chroma

var textL           =  0.278 locked   # chrome primary text lightness
var textC           =  0.018 locked   # chrome primary text chroma
var paperInkL       =  0.258 locked   # document body ink lightness
var paperInkC       =  0.017 locked   # document body ink chroma
var mutedL          =  0.500 locked   # secondary muted text lightness (AA >= 4.5)
var mutedC          =  0.022 locked   # secondary muted text chroma
var borderL         =  0.878 locked   # subtle divider lightness
var borderC         =  0.024 locked   # subtle divider chroma
var borderStrongL   =  0.805 locked   # control border lightness
var borderStrongC   =  0.030 locked   # control border chroma

var onLinkL         =  0.995 locked   # text on primary teal/link buttons
var onLinkC         =  0.002 locked

var dangerH         =  38.0  locked   # vermilion hue
var dangerL         =  0.515 locked   # vermilion lightness (AA >= 4.5)
var dangerC         =  0.148 locked   # vermilion chroma
var warningH        =  78.0  locked   # amber hue
var warningL        =  0.530 locked   # amber lightness (AA >= 4.5)
var warningC        =  0.118 locked   # amber chroma
var successH        = 142.0  locked   # moss hue
var successL        =  0.510 locked   # moss lightness (AA >= 4.5)
var successC        =  0.112 locked   # moss chroma

var headerBgL       =  0.262 locked   # top toolbar top stop
var headerBgDeepL   =  0.205 locked   # top toolbar bottom stop
var headerBgC       =  0.020 locked   # top toolbar chroma
var headerTextL     =  0.930 locked   # top toolbar text lightness
var headerTextC     =  0.020 locked   # top toolbar text chroma
var headerMutedL    =  0.715 locked   # top toolbar doc-name lightness
var headerMutedC    =  0.020 locked   # top toolbar doc-name chroma
var headerAccentH   =  82.0  locked   # top toolbar accent hue
var headerAccentL   =  0.805 locked   # top toolbar accent lightness
var headerAccentC   =  0.125 locked   # top toolbar accent chroma

# ---- inputs (anchors & orientation points) ------------------------------
point canvas       at #ebe4d6                   anchor      label "canvas"
point brand        at #b0802a                   anchor      label "brand"
point link         at #0f6b5f                   anchor      label "link"
point surfaceTint  at oklch(95.0% 0.012 85)     orientation
point readingGray  at oklch(52.0% 0.020 302)    orientation
point headerTint   at oklch(24.0% 0.020 292)    orientation

# ---- outputs (seeds = Ink & Vellum light values) ------------------------
point surface1     at #fbf8f2                   derived     label "surface-1"
point surface2     at #f3eee4                   derived     label "surface-2"
point paper        at #fffdf8                   derived     label "paper"
point codeBg       at #f5f0e6                   derived     label "code-bg"
point text         at #2a2733                   derived     label "text"
point paperInk     at #25222c                   derived     label "paper-ink"
point textMuted    at #655f6e                   derived     label "text-muted"
point border       at #e0d7c7                   derived     label "border"
point borderStrong at #cbbfa9                   derived     label "border-strong"
point onLink       at #ffffff                   derived     label "on-link"
point danger       at #b4441c                   derived     label "danger"
point warning      at #8c5f00                   derived     label "warning"
point success      at #376e33                   derived     label "success"
point headerBg     at #25222f                   derived     label "header-bg"
point headerBgDeep at #17151e                   derived     label "header-bg-deep"
point headerText   at #efe7d6                   derived     label "header-text"
point headerMuted  at #a69fb0                   derived     label "header-muted"
point headerAccent at #e5b75e                   derived     label "header-accent"

# ---- surface ramp -------------------------------------------------------
dL canvas surface1 = surface1StepL
dL canvas surface2 = surface2StepL
dL canvas paper    = paperStepL
dL canvas codeBg   = codeStepL
lock H surfaceTint surface1 surface2 paper codeBg
C surface1 = surface1C
C surface2 = surface2C
C paper    = paperC
C codeBg   = codeC

# ---- reading & border family --------------------------------------------
lock H readingGray text paperInk textMuted
L text      = textL
C text      = textC
L paperInk  = paperInkL
C paperInk  = paperInkC
L textMuted = mutedL
C textMuted = mutedC

lock H surfaceTint border borderStrong
L border       = borderL
C border       = borderC
L borderStrong = borderStrongL
C borderStrong = borderStrongC

contrast text      canvas   >= 7
contrast text      surface1 >= 7
contrast text      surface2 >= 7
contrast paperInk  paper    >= 7
contrast textMuted surface1 >= 4.5
contrast textMuted paper    >= 4.5

# ---- button contrast ----------------------------------------------------
lock H link onLink
L onLink = onLinkL
C onLink = onLinkC
contrast onLink link >= 4.5

# ---- semantic status colors ---------------------------------------------
H danger = dangerH
L danger = dangerL
C danger = dangerC
contrast danger surface1 >= 4.5
contrast danger paper    >= 4.5

H warning = warningH
L warning = warningL
C warning = warningC
contrast warning surface1 >= 4.5
contrast warning paper    >= 4.5

H success = successH
L success = successL
C success = successC
contrast success surface1 >= 4.5
contrast success paper    >= 4.5

# ---- top bar chrome -----------------------------------------------------
lock H headerTint headerBg headerBgDeep headerMuted
L headerBg     = headerBgL
L headerBgDeep = headerBgDeepL
C headerBg     = headerBgC
C headerBgDeep = headerBgC

lock H surfaceTint headerText
L headerText   = headerTextL
C headerText   = headerTextC
L headerMuted  = headerMutedL
C headerMuted  = headerMutedC

H headerAccent = headerAccentH
L headerAccent = headerAccentL
C headerAccent = headerAccentC

contrast headerText   headerBg     >= 7
contrast headerText   headerBgDeep >= 7
contrast headerMuted  headerBg     >= 4.5
contrast headerAccent headerBg     >= 4.5

# ---- themes (13 standardized palettes aligned with GitScope) ------------
theme light {
  canvas       at #ebe4d6
  brand        at #b0802a
  link         at #0f6b5f
  surfaceTint  at oklch(95.0% 0.012 85)
  readingGray  at oklch(52.0% 0.020 302)
  headerTint   at oklch(24.0% 0.020 292)
}

theme warm {
  # Warm antique linen & kraft-paper canvas with pine-emerald & terracotta-plum
  canvas       at #e4d5bc
  brand        at #9b5d1f
  link         at #1c6654
  surfaceTint  at oklch(92.0% 0.024 76)
  readingGray  at oklch(48.0% 0.030 62)
  headerTint   at oklch(25.0% 0.030 58)
  var surface1StepL = 0.048
  var surface2StepL = 0.020
  var paperStepL    = 0.068
  var codeStepL     = 0.028
  var surface1C     = 0.020
  var surface2C     = 0.024
  var paperC        = 0.016
  var codeC         = 0.024
  var textL         = 0.270
  var textC         = 0.030
  var paperInkL     = 0.250
  var paperInkC     = 0.028
  var mutedL        = 0.485
  var mutedC        = 0.032
  var borderL       = 0.840
  var borderC       = 0.032
  var borderStrongL = 0.765
  var borderStrongC = 0.036
  var onLinkL       = 0.990
  var onLinkC       = 0.004
  var dangerL       = 0.500
  var dangerC       = 0.145
  var warningL      = 0.515
  var warningC      = 0.118
  var successL      = 0.495
  var successC      = 0.108
  var headerBgL     = 0.270
  var headerBgDeepL = 0.210
  var headerBgC     = 0.030
  var headerTextL   = 0.930
  var headerTextC   = 0.024
  var headerMutedL  = 0.730
  var headerMutedC  = 0.026
  var headerAccentH = 74.0
  var headerAccentL = 0.810
  var headerAccentC = 0.130
  surface1     at #f3e8d4
  surface2     at #eadcc4
  paper        at #f8f0e0
  codeBg       at #ede0c9
  text         at #322416
  paperInk     at #2b1e12
  textMuted    at #6b5842
  border       at #d5c3a6
  borderStrong at #bfa886
  onLink       at #fbf8f2
  danger       at #a83c19
  warning      at #885900
  success      at #356730
  headerBg     at #33251a
  headerBgDeep at #231810
  headerText   at #f3e7d2
  headerMuted  at #baa68d
  headerAccent at #e6b35a
}

theme sakura {
  # Cherry-blossom petal-pink canvas with crimson-cherry & matcha jade
  canvas       at oklch(88.5% 0.056 352)
  brand        at oklch(48.0% 0.190 356)
  link         at oklch(45.0% 0.125 162)
  surfaceTint  at oklch(94.0% 0.028 350)
  readingGray  at oklch(46.0% 0.034 346)
  headerTint   at oklch(25.0% 0.042 350)
  var surface1StepL = 0.048
  var surface2StepL = 0.022
  var paperStepL    = 0.068
  var codeStepL     = 0.030
  var surface1C     = 0.022
  var surface2C     = 0.030
  var paperC        = 0.014
  var codeC         = 0.028
  var textL         = 0.255
  var textC         = 0.034
  var paperInkL     = 0.240
  var paperInkC     = 0.030
  var mutedL        = 0.475
  var mutedC        = 0.034
  var borderL       = 0.835
  var borderC       = 0.036
  var borderStrongL = 0.755
  var borderStrongC = 0.042
  var onLinkL       = 0.990
  var onLinkC       = 0.004
  var dangerL       = 0.495
  var dangerC       = 0.145
  var warningL      = 0.510
  var warningC      = 0.118
  var successL      = 0.490
  var successC      = 0.110
  var headerBgL     = 0.265
  var headerBgDeepL = 0.205
  var headerBgC     = 0.042
  var headerTextL   = 0.940
  var headerTextC   = 0.018
  var headerMutedL  = 0.740
  var headerMutedC  = 0.028
  var headerAccentH = 352.0
  var headerAccentL = 0.815
  var headerAccentC = 0.130
  surface1     at oklch(93.3% 0.022 350)
  surface2     at oklch(90.7% 0.030 350)
  paper        at oklch(95.3% 0.014 350)
  codeBg       at oklch(91.5% 0.028 350)
  text         at oklch(25.5% 0.034 346)
  paperInk     at oklch(24.0% 0.030 346)
  textMuted    at oklch(47.5% 0.034 346)
  border       at oklch(83.5% 0.036 350)
  borderStrong at oklch(75.5% 0.042 350)
  onLink       at oklch(99.0% 0.004 162)
  danger       at oklch(49.5% 0.145 38)
  warning      at oklch(51.0% 0.118 78)
  success      at oklch(49.0% 0.110 142)
  headerBg     at oklch(26.5% 0.042 350)
  headerBgDeep at oklch(20.5% 0.042 350)
  headerText   at oklch(94.0% 0.018 350)
  headerMuted  at oklch(74.0% 0.028 350)
  headerAccent at oklch(81.5% 0.130 352)
}

theme oceanic {
  # Luminous sea-glass & coastal lagoon canvas with deep cobalt & tangerine
  canvas       at oklch(88.0% 0.052 216)
  brand        at oklch(46.0% 0.165 252)
  link         at oklch(44.5% 0.135 232)
  surfaceTint  at oklch(93.5% 0.026 220)
  readingGray  at oklch(46.0% 0.032 232)
  headerTint   at oklch(24.0% 0.040 226)
  var surface1StepL = 0.050
  var surface2StepL = 0.024
  var paperStepL    = 0.072
  var codeStepL     = 0.032
  var surface1C     = 0.020
  var surface2C     = 0.028
  var paperC        = 0.012
  var codeC         = 0.026
  var textL         = 0.255
  var textC         = 0.032
  var paperInkL     = 0.240
  var paperInkC     = 0.028
  var mutedL        = 0.475
  var mutedC        = 0.032
  var borderL       = 0.830
  var borderC       = 0.034
  var borderStrongL = 0.750
  var borderStrongC = 0.040
  var onLinkL       = 0.990
  var onLinkC       = 0.004
  var dangerL       = 0.495
  var dangerC       = 0.145
  var warningL      = 0.510
  var warningC      = 0.118
  var successL      = 0.490
  var successC      = 0.110
  var headerBgL     = 0.260
  var headerBgDeepL = 0.200
  var headerBgC     = 0.040
  var headerTextL   = 0.940
  var headerTextC   = 0.016
  var headerMutedL  = 0.740
  var headerMutedC  = 0.026
  var headerAccentH = 205.0
  var headerAccentL = 0.820
  var headerAccentC = 0.120
  surface1     at oklch(93.0% 0.020 220)
  surface2     at oklch(90.4% 0.028 220)
  paper        at oklch(95.2% 0.012 220)
  codeBg       at oklch(91.2% 0.026 220)
  text         at oklch(25.5% 0.032 232)
  paperInk     at oklch(24.0% 0.028 232)
  textMuted    at oklch(47.5% 0.032 232)
  border       at oklch(83.0% 0.034 220)
  borderStrong at oklch(75.0% 0.040 220)
  onLink       at oklch(99.0% 0.004 232)
  danger       at oklch(49.5% 0.145 38)
  warning      at oklch(51.0% 0.118 78)
  success      at oklch(49.0% 0.110 142)
  headerBg     at oklch(26.0% 0.040 226)
  headerBgDeep at oklch(20.0% 0.040 226)
  headerText   at oklch(94.0% 0.016 220)
  headerMuted  at oklch(74.0% 0.026 226)
  headerAccent at oklch(82.0% 0.120 205)
}

theme solarized {
  # Sunlit golden ochre parchment canvas with deep cyan-teal & magenta-rose
  canvas       at oklch(89.5% 0.064 92)
  brand        at oklch(46.0% 0.135 198)
  link         at oklch(44.0% 0.125 198)
  surfaceTint  at oklch(94.5% 0.032 88)
  readingGray  at oklch(46.0% 0.032 84)
  headerTint   at oklch(25.0% 0.034 86)
  var surface1StepL = 0.048
  var surface2StepL = 0.022
  var paperStepL    = 0.068
  var codeStepL     = 0.030
  var surface1C     = 0.024
  var surface2C     = 0.032
  var paperC        = 0.016
  var codeC         = 0.030
  var textL         = 0.260
  var textC         = 0.032
  var paperInkL     = 0.245
  var paperInkC     = 0.028
  var mutedL        = 0.480
  var mutedC        = 0.032
  var borderL       = 0.840
  var borderC       = 0.038
  var borderStrongL = 0.760
  var borderStrongC = 0.044
  var onLinkL       = 0.990
  var onLinkC       = 0.004
  var dangerL       = 0.500
  var dangerC       = 0.145
  var warningL      = 0.515
  var warningC      = 0.118
  var successL      = 0.495
  var successC      = 0.110
  var headerBgL     = 0.265
  var headerBgDeepL = 0.205
  var headerBgC     = 0.034
  var headerTextL   = 0.940
  var headerTextC   = 0.020
  var headerMutedL  = 0.740
  var headerMutedC  = 0.028
  var headerAccentH = 82.0
  var headerAccentL = 0.820
  var headerAccentC = 0.130
  surface1     at oklch(94.3% 0.024 88)
  surface2     at oklch(91.7% 0.032 88)
  paper        at oklch(96.3% 0.016 88)
  codeBg       at oklch(92.5% 0.030 88)
  text         at oklch(26.0% 0.032 84)
  paperInk     at oklch(24.5% 0.028 84)
  textMuted    at oklch(48.0% 0.032 84)
  border       at oklch(84.0% 0.038 88)
  borderStrong at oklch(76.0% 0.044 88)
  onLink       at oklch(99.0% 0.004 198)
  danger       at oklch(50.0% 0.145 38)
  warning      at oklch(51.5% 0.118 78)
  success      at oklch(49.5% 0.110 142)
  headerBg     at oklch(26.5% 0.034 86)
  headerBgDeep at oklch(20.5% 0.034 86)
  headerText   at oklch(94.0% 0.020 88)
  headerMuted  at oklch(74.0% 0.028 86)
  headerAccent at oklch(82.0% 0.130 82)
}

theme lavender {
  # Dreamy wisteria-lilac canvas with royal amethyst & warm olive-gold
  canvas       at oklch(87.5% 0.056 294)
  brand        at oklch(45.5% 0.195 288)
  link         at oklch(44.5% 0.175 288)
  surfaceTint  at oklch(93.5% 0.028 292)
  readingGray  at oklch(46.0% 0.036 288)
  headerTint   at oklch(24.0% 0.044 290)
  var surface1StepL = 0.052
  var surface2StepL = 0.024
  var paperStepL    = 0.074
  var codeStepL     = 0.032
  var surface1C     = 0.022
  var surface2C     = 0.030
  var paperC        = 0.014
  var codeC         = 0.028
  var textL         = 0.250
  var textC         = 0.036
  var paperInkL     = 0.235
  var paperInkC     = 0.032
  var mutedL        = 0.470
  var mutedC        = 0.036
  var borderL       = 0.825
  var borderC       = 0.038
  var borderStrongL = 0.745
  var borderStrongC = 0.044
  var onLinkL       = 0.990
  var onLinkC       = 0.004
  var dangerL       = 0.490
  var dangerC       = 0.145
  var warningL      = 0.505
  var warningC      = 0.118
  var successL      = 0.485
  var successC      = 0.110
  var headerBgL     = 0.260
  var headerBgDeepL = 0.200
  var headerBgC     = 0.044
  var headerTextL   = 0.940
  var headerTextC   = 0.018
  var headerMutedL  = 0.740
  var headerMutedC  = 0.028
  var headerAccentH = 290.0
  var headerAccentL = 0.820
  var headerAccentC = 0.120
  surface1     at oklch(92.7% 0.022 292)
  surface2     at oklch(89.9% 0.030 292)
  paper        at oklch(94.9% 0.014 292)
  codeBg       at oklch(90.7% 0.028 292)
  text         at oklch(25.0% 0.036 288)
  paperInk     at oklch(23.5% 0.032 288)
  textMuted    at oklch(47.0% 0.036 288)
  border       at oklch(82.5% 0.038 292)
  borderStrong at oklch(74.5% 0.044 292)
  onLink       at oklch(99.0% 0.004 288)
  danger       at oklch(49.0% 0.145 38)
  warning      at oklch(50.5% 0.118 78)
  success      at oklch(48.5% 0.110 142)
  headerBg     at oklch(26.0% 0.044 290)
  headerBgDeep at oklch(20.0% 0.044 290)
  headerText   at oklch(94.0% 0.018 292)
  headerMuted  at oklch(74.0% 0.028 290)
  headerAccent at oklch(82.0% 0.120 290)
}

theme dark {
  canvas       at #121117
  brand        at #d9a84e
  link         at #57c0ac
  surfaceTint  at oklch(24.0% 0.016 292)
  readingGray  at oklch(78.0% 0.016 82)
  headerTint   at oklch(22.0% 0.020 292)
  var surface1StepL = 0.042
  var surface2StepL = 0.068
  var paperStepL    = 0.055
  var codeStepL     = 0.088
  var surface1C     = 0.014
  var surface2C     = 0.016
  var paperC        = 0.015
  var codeC         = 0.018
  var textL         = 0.908
  var textC         = 0.016
  var paperInkL     = 0.920
  var paperInkC     = 0.016
  var mutedL        = 0.695
  var mutedC        = 0.022
  var borderL       = 0.305
  var borderC       = 0.018
  var borderStrongL = 0.382
  var borderStrongC = 0.022
  var onLinkL       = 0.215
  var onLinkC       = 0.024
  var dangerL       = 0.720
  var dangerC       = 0.145
  var warningL      = 0.790
  var warningC      = 0.125
  var successL      = 0.775
  var successC      = 0.115
  var headerBgL     = 0.250
  var headerBgDeepL = 0.195
  var headerBgC     = 0.020
  var headerTextL   = 0.925
  var headerTextC   = 0.018
  var headerMutedL  = 0.715
  var headerMutedC  = 0.020
  var headerAccentL = 0.805
  var headerAccentC = 0.125
  surface1     at #1b1a22
  surface2     at #22202a
  paper        at #1f1d26
  codeBg       at #27242f
  text         at #e6e0d3
  paperInk     at #e9e3d6
  textMuted    at #a49cad
  border       at #2f2c38
  borderStrong at #443f4f
  onLink       at #10201d
  danger       at #ef7c55
  warning      at #e2b24c
  success      at #86c47a
  headerBg     at #25222f
  headerBgDeep at #17151e
  headerText   at #efe7d6
  headerMuted  at #a69fb0
  headerAccent at #e5b75e
}

theme synthwave {
  # Royal ultraviolet-plum canvas with neon magenta & electric cyan
  canvas       at oklch(21.0% 0.095 292)
  brand        at oklch(74.0% 0.230 348)
  link         at oklch(81.0% 0.130 192)
  surfaceTint  at oklch(28.0% 0.105 288)
  readingGray  at oklch(80.0% 0.032 295)
  headerTint   at oklch(22.0% 0.095 292)
  var surface1StepL = 0.044
  var surface2StepL = 0.072
  var paperStepL    = 0.056
  var codeStepL     = 0.092
  var surface1C     = 0.088
  var surface2C     = 0.092
  var paperC        = 0.085
  var codeC         = 0.095
  var textL         = 0.935
  var textC         = 0.018
  var paperInkL     = 0.945
  var paperInkC     = 0.016
  var mutedL        = 0.765
  var mutedC        = 0.032
  var borderL       = 0.370
  var borderC       = 0.060
  var borderStrongL = 0.455
  var borderStrongC = 0.068
  var onLinkL       = 0.190
  var onLinkC       = 0.025
  var dangerL       = 0.760
  var dangerC       = 0.155
  var warningL      = 0.835
  var warningC      = 0.135
  var successL      = 0.815
  var successC      = 0.130
  var headerBgL     = 0.245
  var headerBgDeepL = 0.185
  var headerBgC     = 0.092
  var headerTextL   = 0.945
  var headerTextC   = 0.016
  var headerMutedL  = 0.755
  var headerMutedC  = 0.032
  var headerAccentH = 348.0
  var headerAccentL = 0.800
  var headerAccentC = 0.170
  surface1     at oklch(25.4% 0.088 288)
  surface2     at oklch(28.2% 0.092 288)
  paper        at oklch(26.6% 0.085 288)
  codeBg       at oklch(30.2% 0.095 288)
  text         at oklch(93.5% 0.018 295)
  paperInk     at oklch(94.5% 0.016 295)
  textMuted    at oklch(76.5% 0.032 295)
  border       at oklch(37.0% 0.060 288)
  borderStrong at oklch(45.5% 0.068 288)
  onLink       at oklch(19.0% 0.025 192)
  danger       at oklch(76.0% 0.155 38)
  warning      at oklch(83.5% 0.135 78)
  success      at oklch(81.5% 0.130 142)
  headerBg     at oklch(24.5% 0.092 292)
  headerBgDeep at oklch(18.5% 0.092 292)
  headerText   at oklch(94.5% 0.016 288)
  headerMuted  at oklch(75.5% 0.032 292)
  headerAccent at oklch(80.0% 0.170 348)
}

theme cyberAmber {
  # Roasted umber-bronze canvas with molten amber gold & cobalt
  canvas       at oklch(22.0% 0.064 48)
  brand        at oklch(82.5% 0.175 84)
  link         at oklch(78.0% 0.130 244)
  surfaceTint  at oklch(29.0% 0.072 54)
  readingGray  at oklch(80.0% 0.028 68)
  headerTint   at oklch(23.0% 0.064 50)
  var surface1StepL = 0.044
  var surface2StepL = 0.072
  var paperStepL    = 0.056
  var codeStepL     = 0.092
  var surface1C     = 0.062
  var surface2C     = 0.066
  var paperC        = 0.060
  var codeC         = 0.068
  var textL         = 0.935
  var textC         = 0.018
  var paperInkL     = 0.945
  var paperInkC     = 0.016
  var mutedL        = 0.770
  var mutedC        = 0.028
  var borderL       = 0.380
  var borderC       = 0.048
  var borderStrongL = 0.465
  var borderStrongC = 0.054
  var onLinkL       = 0.185
  var onLinkC       = 0.025
  var dangerL       = 0.765
  var dangerC       = 0.155
  var warningL      = 0.840
  var warningC      = 0.135
  var successL      = 0.820
  var successC      = 0.125
  var headerBgL     = 0.250
  var headerBgDeepL = 0.190
  var headerBgC     = 0.064
  var headerTextL   = 0.945
  var headerTextC   = 0.018
  var headerMutedL  = 0.760
  var headerMutedC  = 0.028
  var headerAccentH = 84.0
  var headerAccentL = 0.835
  var headerAccentC = 0.155
  surface1     at oklch(26.4% 0.062 54)
  surface2     at oklch(29.2% 0.066 54)
  paper        at oklch(27.6% 0.060 54)
  codeBg       at oklch(31.2% 0.068 54)
  text         at oklch(93.5% 0.018 68)
  paperInk     at oklch(94.5% 0.016 68)
  textMuted    at oklch(77.0% 0.028 68)
  border       at oklch(38.0% 0.048 54)
  borderStrong at oklch(46.5% 0.054 54)
  onLink       at oklch(18.5% 0.025 244)
  danger       at oklch(76.5% 0.155 38)
  warning      at oklch(84.0% 0.135 78)
  success      at oklch(82.0% 0.125 142)
  headerBg     at oklch(25.0% 0.064 50)
  headerBgDeep at oklch(19.0% 0.064 50)
  headerText   at oklch(94.5% 0.018 54)
  headerMuted  at oklch(76.0% 0.028 50)
  headerAccent at oklch(83.5% 0.155 84)
}

theme nordic {
  # Deep twilight fjord blue canvas with glacial cyan & aurora coral
  canvas       at oklch(23.0% 0.070 244)
  brand        at oklch(84.0% 0.135 198)
  link         at oklch(82.0% 0.130 205)
  surfaceTint  at oklch(30.0% 0.076 238)
  readingGray  at oklch(80.0% 0.026 232)
  headerTint   at oklch(23.0% 0.070 242)
  var surface1StepL = 0.042
  var surface2StepL = 0.070
  var paperStepL    = 0.054
  var codeStepL     = 0.088
  var surface1C     = 0.068
  var surface2C     = 0.072
  var paperC        = 0.065
  var codeC         = 0.074
  var textL         = 0.940
  var textC         = 0.016
  var paperInkL     = 0.950
  var paperInkC     = 0.014
  var mutedL        = 0.780
  var mutedC        = 0.026
  var borderL       = 0.390
  var borderC       = 0.052
  var borderStrongL = 0.475
  var borderStrongC = 0.058
  var onLinkL       = 0.190
  var onLinkC       = 0.025
  var dangerL       = 0.775
  var dangerC       = 0.150
  var warningL      = 0.845
  var warningC      = 0.135
  var successL      = 0.825
  var successC      = 0.125
  var headerBgL     = 0.255
  var headerBgDeepL = 0.195
  var headerBgC     = 0.070
  var headerTextL   = 0.945
  var headerTextC   = 0.014
  var headerMutedL  = 0.765
  var headerMutedC  = 0.026
  var headerAccentH = 198.0
  var headerAccentL = 0.840
  var headerAccentC = 0.130
  surface1     at oklch(27.2% 0.068 238)
  surface2     at oklch(30.0% 0.072 238)
  paper        at oklch(28.4% 0.065 238)
  codeBg       at oklch(31.8% 0.074 238)
  text         at oklch(94.0% 0.016 232)
  paperInk     at oklch(95.0% 0.014 232)
  textMuted    at oklch(78.0% 0.026 232)
  border       at oklch(39.0% 0.052 238)
  borderStrong at oklch(47.5% 0.058 238)
  onLink       at oklch(19.0% 0.025 205)
  danger       at oklch(77.5% 0.150 38)
  warning      at oklch(84.5% 0.135 78)
  success      at oklch(82.5% 0.125 142)
  headerBg     at oklch(25.5% 0.070 242)
  headerBgDeep at oklch(19.5% 0.070 242)
  headerText   at oklch(94.5% 0.014 238)
  headerMuted  at oklch(76.5% 0.026 242)
  headerAccent at oklch(84.0% 0.130 198)
}

theme emerald {
  # Lush botanical pine-malachite canvas with sunlit jade & wild orchid
  canvas       at oklch(22.0% 0.066 164)
  brand        at oklch(84.0% 0.165 142)
  link         at oklch(82.0% 0.145 152)
  surfaceTint  at oklch(29.0% 0.072 160)
  readingGray  at oklch(80.0% 0.026 158)
  headerTint   at oklch(22.0% 0.066 162)
  var surface1StepL = 0.044
  var surface2StepL = 0.070
  var paperStepL    = 0.055
  var codeStepL     = 0.090
  var surface1C     = 0.064
  var surface2C     = 0.068
  var paperC        = 0.062
  var codeC         = 0.070
  var textL         = 0.935
  var textC         = 0.016
  var paperInkL     = 0.945
  var paperInkC     = 0.014
  var mutedL        = 0.770
  var mutedC        = 0.026
  var borderL       = 0.380
  var borderC       = 0.048
  var borderStrongL = 0.465
  var borderStrongC = 0.054
  var onLinkL       = 0.190
  var onLinkC       = 0.025
  var dangerL       = 0.770
  var dangerC       = 0.150
  var warningL      = 0.840
  var warningC      = 0.135
  var successL      = 0.820
  var successC      = 0.125
  var headerBgL     = 0.250
  var headerBgDeepL = 0.190
  var headerBgC     = 0.066
  var headerTextL   = 0.945
  var headerTextC   = 0.014
  var headerMutedL  = 0.760
  var headerMutedC  = 0.026
  var headerAccentH = 142.0
  var headerAccentL = 0.835
  var headerAccentC = 0.145
  surface1     at oklch(26.4% 0.064 160)
  surface2     at oklch(29.0% 0.068 160)
  paper        at oklch(27.5% 0.062 160)
  codeBg       at oklch(31.0% 0.070 160)
  text         at oklch(93.5% 0.016 158)
  paperInk     at oklch(94.5% 0.014 158)
  textMuted    at oklch(77.0% 0.026 158)
  border       at oklch(38.0% 0.048 160)
  borderStrong at oklch(46.5% 0.054 160)
  onLink       at oklch(19.0% 0.025 152)
  danger       at oklch(77.0% 0.150 38)
  warning      at oklch(84.0% 0.135 78)
  success      at oklch(82.0% 0.125 142)
  headerBg     at oklch(25.0% 0.066 162)
  headerBgDeep at oklch(19.0% 0.066 162)
  headerText   at oklch(94.5% 0.014 160)
  headerMuted  at oklch(76.0% 0.026 162)
  headerAccent at oklch(83.5% 0.145 142)
}

theme crimson {
  # Deep burgundy-garnet velvet canvas with molten tangerine & electric aqua
  canvas       at oklch(21.5% 0.082 16)
  brand        at oklch(78.0% 0.185 42)
  link         at oklch(82.0% 0.125 200)
  surfaceTint  at oklch(28.5% 0.088 20)
  readingGray  at oklch(80.0% 0.026 24)
  headerTint   at oklch(22.0% 0.082 18)
  var surface1StepL = 0.044
  var surface2StepL = 0.072
  var paperStepL    = 0.056
  var codeStepL     = 0.090
  var surface1C     = 0.078
  var surface2C     = 0.082
  var paperC        = 0.076
  var codeC         = 0.084
  var textL         = 0.935
  var textC         = 0.016
  var paperInkL     = 0.945
  var paperInkC     = 0.014
  var mutedL        = 0.770
  var mutedC        = 0.026
  var borderL       = 0.375
  var borderC       = 0.058
  var borderStrongL = 0.460
  var borderStrongC = 0.064
  var onLinkL       = 0.190
  var onLinkC       = 0.025
  var dangerL       = 0.770
  var dangerC       = 0.155
  var warningL      = 0.840
  var warningC      = 0.135
  var successL      = 0.820
  var successC      = 0.125
  var headerBgL     = 0.250
  var headerBgDeepL = 0.190
  var headerBgC     = 0.082
  var headerTextL   = 0.945
  var headerTextC   = 0.016
  var headerMutedL  = 0.760
  var headerMutedC  = 0.026
  var headerAccentH = 42.0
  var headerAccentL = 0.810
  var headerAccentC = 0.160
  surface1     at oklch(25.9% 0.078 20)
  surface2     at oklch(28.7% 0.082 20)
  paper        at oklch(27.1% 0.076 20)
  codeBg       at oklch(30.5% 0.084 20)
  text         at oklch(93.5% 0.016 24)
  paperInk     at oklch(94.5% 0.014 24)
  textMuted    at oklch(77.0% 0.026 24)
  border       at oklch(37.5% 0.058 20)
  borderStrong at oklch(46.0% 0.064 20)
  onLink       at oklch(19.0% 0.025 200)
  danger       at oklch(77.0% 0.155 38)
  warning      at oklch(84.0% 0.135 78)
  success      at oklch(82.0% 0.125 142)
  headerBg     at oklch(25.0% 0.082 18)
  headerBgDeep at oklch(19.0% 0.082 18)
  headerText   at oklch(94.5% 0.016 20)
  headerMuted  at oklch(76.0% 0.026 18)
  headerAccent at oklch(81.0% 0.160 42)
}

theme highContrast {
  canvas       at #05060a
  brand        at #f2ca52
  link         at #68e0f5
  surfaceTint  at oklch(16.0% 0.008 260)
  readingGray  at oklch(88.0% 0.006 260)
  headerTint   at oklch(12.0% 0.008 260)
  var surface1StepL = 0.055
  var surface2StepL = 0.095
  var paperStepL    = 0.040
  var codeStepL     = 0.115
  var surface1C     = 0.006
  var surface2C     = 0.008
  var paperC        = 0.005
  var codeC         = 0.008
  var textL         = 0.985
  var textC         = 0.004
  var paperInkL     = 0.990
  var paperInkC     = 0.004
  var mutedL        = 0.820
  var mutedC        = 0.008
  var borderL       = 0.440
  var borderC       = 0.008
  var borderStrongL = 0.560
  var borderStrongC = 0.010
  var onLinkL       = 0.120
  var onLinkC       = 0.010
  var dangerL       = 0.780
  var dangerC       = 0.165
  var warningL      = 0.860
  var warningC      = 0.145
  var successL      = 0.840
  var successC      = 0.140
  var headerBgL     = 0.160
  var headerBgDeepL = 0.100
  var headerBgC     = 0.006
  var headerTextL   = 0.985
  var headerTextC   = 0.004
  var headerMutedL  = 0.820
  var headerMutedC  = 0.008
  var headerAccentH = 88.0
  var headerAccentL = 0.865
  var headerAccentC = 0.150
  surface1     at #0d1016
  surface2     at #161a24
  paper        at #0a0c12
  codeBg       at #1b202b
  text         at #fafbfd
  paperInk     at #ffffff
  textMuted    at #c5cbd6
  border       at #525866
  borderStrong at #737a8c
  onLink       at #04080a
  danger       at #ff8d6b
  warning      at #ffd059
  success      at #8be88e
  headerBg     at #0c0e14
  headerBgDeep at #05060a
  headerText   at #fafbfd
  headerMuted  at #c5cbd6
  headerAccent at #f5d15c
}

solver gauss-newton iterations 60 tolerance 1e-6`,

  preview: {
    html: `<header class="bar"><span class="brand">Markdown<em>2</em></span><span class="doc">essay.md</span></header>
<div class="desk">
  <article class="paper">
    <h1>Ink &amp; Vellum</h1>
    <p>Body prose on <code>paper</code> with <a href="#">inline links</a> and <span class="muted">secondary captions</span>.</p>
    <div class="card"><strong>surface1</strong> · <span class="ok">Decoded</span> · <span class="warn">Dirty</span> · <span class="err">Failed</span></div>
    <p><span class="btn">Primary action</span></p>
  </article>
</div>`,
    css: `body { margin: 0; font: 14px/1.6 system-ui, sans-serif; background: var(--color-canvas); color: var(--color-text); }
.bar { display: flex; gap: 12px; align-items: baseline; padding: 10px 18px; background: linear-gradient(180deg, var(--color-header-bg), var(--color-header-bg-deep)); color: var(--color-header-text); border-bottom: 1px solid color-mix(in oklab, var(--color-header-accent) 35%, transparent); }
.brand { font: 600 17px Georgia, serif; }
.brand em { color: var(--color-header-accent); }
.doc { font-size: 12px; color: var(--color-header-muted); }
.desk { padding: 20px; }
.paper { max-width: 520px; margin: 0 auto; padding: 20px 24px; background: var(--color-paper); color: var(--color-paper-ink); border: 1px solid var(--color-border); border-radius: 6px; }
h1 { margin: 0 0 10px; font: 700 24px Georgia, serif; }
code { background: var(--color-code-bg); padding: 2px 5px; border-radius: 4px; font-size: 0.88em; }
a { color: var(--color-link); }
.muted { color: var(--color-text-muted); }
.card { background: var(--color-surface-1); border: 1px solid var(--color-border); border-radius: 8px; padding: 10px 12px; margin: 12px 0; }
.ok { color: var(--color-success); font-weight: 600; }
.warn { color: var(--color-warning); font-weight: 600; }
.err { color: var(--color-danger); font-weight: 600; }
.btn { display: inline-block; background: var(--color-link); color: var(--color-on-link); padding: 6px 12px; border-radius: 7px; font-weight: 600; }`,
  },
};
