#!/usr/bin/env python3
"""Builds data/gases.json: what the popular targets glow in, for the target window.

One line per target, checked by hand against published spectra and the many
well-known narrowband and colour pictures of each. Levels are 0 to 4, for an
amateur rig over a few hours:

    4  very bright: the main signal        2  clear, but needs more time
    3  bright                              1  faint: long hours, or only in parts
    0  none worth shooting

Each level has a letter: k = known (my reading agreed, to within a level,
by a second independent source: see "Cross-check" below), e = estimated
(from published pictures and write-ups only; a live survey reading replaces
it), m = measured (a survey reading or catalogue value stored here, for
the catalogue passes below), t = from type (what this kind of object nearly always shows; not
checked for this one), u = not known (the digit is then "-"). Broadband (bb) is how it looks in
L or RGB without a narrowband filter. Hα shows in the red channel, so an
emission nebula with Hα 3 or more is at least 1 here, never 0.

Notes are optional: "ha:", "o3:", "s2:", "bb:" for a gas, "tip:" for the
filter advice, separated by " | ". A size (arcminutes, "major x minor") is
given only where the general catalogues get it wrong for imaging, and a kind
only where they get the type wrong.

Levels are how bright the gas is, not how much it stands out in a picture: a
faint shell that looks striking after 30 hours is still "clear" or "faint".
They're on the same scale as the narrowband survey's measurements (see
tools/check_gases.py), which fill in anything marked "u" here.

Cross-check (11 Dec 2026): every level first marked "k" was compared with a
second, independent source, and kept as "k" only where the two agree to
within a level; the rest became "e" (or "t" where it is only the type rule,
such as no OIII in a cluster), and every real disagreement was decided by
hand and noted in the write-up. The second sources:
  - emission, reflection and remnants: the narrowband survey (NSNS) read
    over the object, or its peak for thin filaments; Finkbeiner's all-sky Hα
    further south; Sharpless's brightness class for Hα;
  - galaxies: Hα+[NII] equivalent width from 11HUGS (Kennicutt et al. 2008)
    or the Herschel Reference Survey (Boselli et al. 2015); RGB from the
    NGC 2000.0 magnitude by the planner's own rule; the Magellanic Clouds
    from Finkbeiner across them;
  - planetaries: Hα from Frew et al. 2013's fluxes over the Strasbourg-ESO
    (Acker et al. 1992) diameters, or the survey's peak where it resolves
    them; RGB from the NGC 2000.0 magnitude;
  - dark clouds: Lynds' opacity class (6 darkest) for RGB, Finkbeiner for
    any Hα glow behind them;
  - reflection nebulae: van den Bergh's surface brightness class for RGB;
  - clusters: NGC 2000.0 magnitudes for RGB, Finkbeiner for the field's Hα.
Clusters, globulars, dust clouds and reflection nebulae in a glowing part of
the Milky Way show the field's Hα a level under Finkbeiner's reading, with a
note that the glow is round them, not theirs.

Second cross-check (15 Dec 2026): the e, t and u levels of the best-known
targets were checked again against two kinds of source:
  - spectra: line ratios to Hα from slit and integral-field spectra and the
    catalogues of them (Acker et al. 1992 for planetaries; Shaver et al. 1983,
    Danks et al. 1976 and Hawley 2011 for southern HII regions), with the dust
    in front allowed for, since an imager sees the reddened ratio;
  - AstroBin acquisition data: which filters imagers use or drop, and what
    they say about each gas. Hours per filter count for little, as most
    imagers give every filter the same time.
A level became "k" only where two independent sources agree to within a
level (two spectra, or a spectrum and clear imager reports); a star's type or
Sharpless's brightness class alone was not enough to change a level or make
it "k". Where imagers disagreed with a single spectrum, their level was kept.
RCW regions with no spectrum stay "u", so the planner goes on predicting
their OIII and SII from the star lighting them.

Objects that aren't here still get advice: measured from the narrowband
survey in the north, the all-sky Hα survey and the star lighting them
(data/hotstars.json) in the south, and from their type.

    python3 tools/build_gases.py
"""
import json
import pathlib
import re

# kind: hii (emission nebula / HII region), pn (planetary), snr (supernova
# remnant), wr (Wolf-Rayet or stellar-wind bubble), rn (reflection),
# mix (emission + reflection), gal (galaxy), dark, gc (globular cluster),
# oc (open cluster, star cloud or asterism).
#
# name | other names | kind | Hα OIII SII BB | size | notes
TABLE = r"""
# ---- Orion, Taurus, Auriga, Monoceros, Gemini ----
M42 | NGC 1976|Orion Nebula|Sh2-281 | hii | 4k 3k 2k 4k | 85x60 | o3: Bright round the Trapezium, from its hot O stars. | s2: Along the outer edges and the dark bay. | tip: Bright core: needs short frames as well as long ones (HDR).
M43 | NGC 1982|De Mairan's Nebula | hii | 4k 3k 3k 3k | 20x15 | o3: Weaker than in M42 next door: lit by one cooler star.
NGC 1977 | Running Man Nebula|Sh2-279 | mix | 3k 0e 3m 4e | 20x10 | ha: Its HII region (Sh2-279) glows strongly behind the blue. | bb: Blue reflection: broadband shows it best. | o3: None: lit by a B1 star, too cool to make much OIII. | s2: Fairly strong, as in most nebulae lit by B stars.
M78 | NGC 2068|Casper the Friendly Ghost | rn | 1k 0k 1k 4k | 8x6 | bb: Blue reflection with dark dust; Barnard's Loop nearby is Hα.
IC 434 | Horsehead Nebula|Barnard 33 | hii | 4k 1k 2k 2e | 60x10 | ha: The glowing curtain behind the Horsehead. | o3: Faint and patchy.
NGC 2024 | Flame Nebula|Sh2-277 | mix | 3k 1k 2e 3k | 30x30 | bb: Orange-yellow in RGB, with dust lanes. | s2: Clear, though weak for its Hα: the Flame's red glow is mostly Hα and NII.
Sh2-276 | Barnard's Loop | hii | 3k 1k 1k 1e | 600x200 | o3: Very faint.
Sh2-264 | Lambda Orionis Ring|Angelfish Nebula | hii | 3k 1k 1k 1k | 300x300 | o3: Some in the middle, round Lambda Orionis.
NGC 1499 | California Nebula|Sh2-220 | hii | 4k 1k 2k 1k | 160x40 | o3: Faint: lit by one cooler O star (Xi Persei).
IC 405 | Flaming Star Nebula|Sh2-229|Caldwell 31 | mix | 4k 1k 2k 3k | 50x30 | bb: Blue reflection round AE Aurigae, red Hα beyond.
IC 410 | Tadpoles|Sh2-236|Tadpoles Nebula | hii | 4k 3k 3k 1k | 40x30 | o3: Strong round the Tadpoles.
IC 417 | Spider Nebula|Sh2-234 | hii | 4k 1k 2k 1k | 13x10
NGC 1931 | Fly Nebula|Sh2-237 | mix | 3k 0k 2k 2e | 4x4 | o3: Almost none: its B stars are too cool for much OIII. | s2: Clear: much of its red light is SII and NII as well as Hα.
Sh2-235 | | hii | 3k 0k 2k 1k | 40x30 | tip: Almost no OIII: Hα with SII works best.
IC 443 | Jellyfish Nebula|Sh2-248 | snr | 4k 2k 3k 1k | 50x40 | o3: Some along the bright rim. | s2: Strong, as in every supernova remnant.
Sh2-240 | Simeis 147|Spaghetti Nebula | snr | 3k 1k 3k 1k | 200x180 | o3: Very faint.
NGC 2237 | Rosette Nebula|Sh2-275|Caldwell 49 | hii | 4k 3k 3k 2e | 80x60 | o3: Strong in the middle, from the cluster's O stars.
NGC 2174 | Monkey Head Nebula|Sh2-252 | hii | 4k 2k 3k 1k | 40x30
NGC 2264 | Cone Nebula|Christmas Tree Cluster|Fox Fur Nebula|Sh2-273 | mix | 4k 1k 2k 3e | 60x40 | bb: Blue reflection near the cluster, and dust. | o3: Faint.
IC 2177 | Seagull Nebula|Sh2-292|Sh2-296|vdB 93|RCW 2 | hii | 4k 1k 2k 2e | 120x40
Sh2-308 | Dolphin Head Nebula|RCW 11 | wr | 1k 4k 0k 0e | 40x40 | ha: Little. | o3: The whole bubble, blown by the Wolf-Rayet star WR 6. | tip: Usually shot in HOO: the OIII bubble is the picture; skip SII.
NGC 2359 | Thor's Helmet|Sh2-298|RCW 5|Duck Nebula | wr | 4k 4k 2k 1k | 16x8 | o3: As bright as Hα: blue-green helmet.
Sh2-261 | Lower's Nebula | hii | 3k 1k 2k 1k | 40x30
Sh2-274 | Medusa Nebula|Abell 21|PN A66 21 | pn | 2k 3k 2k 0e | 12x10
NGC 2392 | Eskimo Nebula|Caldwell 39 | pn | 3k 4k 0k 2k | 1x1 | s2: Very weak: only a few small knots show, after many hours.
Sh2-284 | | hii | 3k 2k 2k 1k | 50x50 | o3: Some in the middle, round the young cluster Dolidze 25.
Sh2-301 | RCW 6 | hii | 3k 2e 2e 1k | 10x10
Sh2-302 | | hii | 3k 0e 1e 1k | 15x15
NGC 2467 | Skull and Crossbones Nebula|Sh2-311|RCW 16 | hii | 4k 3k 2k 1k | 16x16
NGC 2440 | | pn | 3k 4k 1k 1k | 1x1 | ha: Much of its red light is NII, which a wide Hα filter also passes. | s2: Weak: about a twentieth of Hα; the red glow is mostly NII.

# ---- Cassiopeia, Perseus, Cepheus ----
IC 1805 | Heart Nebula|Sh2-190 | hii | 4k 3k 2k 1k | 150x150 | o3: Good in the middle, round the cluster Melotte 15.
IC 1795 | Fishhead Nebula | hii | 4k 2k 3k 1k | 30x20
IC 1848 | Soul Nebula|Sh2-199 | hii | 4k 2k 2k 1k | 150x75 | o3: Some, round its two clusters.
NGC 281 | Pacman Nebula|Sh2-184 | hii | 4k 2k 2k 1k | 35x30
NGC 7635 | Bubble Nebula|Sh2-162|Caldwell 11 | hii | 4k 3k 2k 1k | 15x8 | o3: The bubble itself. | tip: The bubble is small; the cloud round it is large.
Sh2-157 | Lobster Claw Nebula | hii | 4k 1m 2k 1k | 60x50
NGC 7538 | Sh2-158|Northern Lagoon | hii | 4k 3m 3m 1e | 9x9 | o3: Bright for its size: lit by a very hot O3.5 star.
NGC 7822 | Sh2-171|Cederblad 214 | hii | 4k 2k 3k 1k | 100x60 | o3: Some, round the middle and the dark pillars. | tip: The pillars stand out in SII.
NGC 7380 | Wizard Nebula|Sh2-142 | hii | 4k 2k 3k 1k | 25x20
Sh2-155 | Cave Nebula|Caldwell 9 | mix | 3k 1k 2k 2e | 50x30 | bb: Dust and a blue reflection edge.
IC 1396 | Elephant's Trunk Nebula|Sh2-131 | hii | 4k 2k 3k 1k | 170x140 | o3: Across the middle, from the O star HD 206267.
Sh2-132 | Lion Nebula | hii | 3k 2k 2k 1k | 90x60 | o3: Some, mostly in the middle; an arc lies just south of the Wolf-Rayet star WR 153.
Sh2-129 | Flying Bat Nebula|Ou 4|Squid Nebula|Flying Bat and Squid|Bat and Squid | hii | 3k 1k 2k 1k | 140x120 | o3: Only the Squid (Ou 4) inside it: very faint, 20 hours or more.
Sh2-136 | Ghost Nebula|vdB 141 | rn | 0k 0k 0k 2k | 15x15 | bb: Faint brown dust with a little reflection.
IC 59 | Gamma Cassiopeiae Nebula|Sh2-185|IC 63|Ghost of Cassiopeia | mix | 3k 0k 1k 3k | 60x40 | ha: Red in IC 63. | bb: Blue reflection in IC 59.
Sh2-188 | Dolphin's Tail | pn | 2m 2k 1k 0e | 10x8
Sh2-174 | | pn | 2e 2k 1k 0e | 10x10 | o3: Mostly on the side next to the white dwarf GD 561.
NGC 7023 | Iris Nebula|Caldwell 4 | rn | 0k 0k 0k 4k | 18x18 | bb: Blue reflection in a field of brown dust.
IC 5146 | Cocoon Nebula|Sh2-125|Caldwell 19 | mix | 3k 0k 2k 3k | 12x12 | tip: The dark lane Barnard 168 runs from it.
NGC 7129 | | rn | 1k 0k 0k 3k | 8x8
Sh2-173 | | hii | 3k 0k 1k 1k | 30x30 | tip: Almost no OIII: shoot Hα and SII.
Sh2-170 | | hii | 3k 1k 2k 1k | 15x15 | s2: Clear, about a sixth of its Hα: worth an SII filter.
Sh2-202 | | hii | 3k 0m 1k 1e | 120x30 | o3: Almost none: Hα with SII works best.
Sh2-216 | | pn | 2k 1k 1k 0e | 100x100 | o3: Very faint; one of the largest planetaries in the sky. | s2: Faint, strongest on the west side where the shell meets interstellar gas.
NGC 1491 | Fossil Footprint Nebula|Sh2-206 | hii | 4k 2k 2k 1k | 25x25
NGC 1333 | | rn | 1k 0k 0k 3k | 10x10 | ha: Tiny red jets (Herbig-Haro objects).
IC 348 | | rn | 1k 0k 0k 3k | 10x10 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα.
M76 | NGC 650|Little Dumbbell|Little Dumbbell Nebula|Cork Nebula|Barbell Nebula | pn | 3k 3k 3k 1k | 3x2
NGC 1514 | Crystal Ball Nebula | pn | 3k 3k 0k 1k | 2x2 | tip: No SII to speak of: shoot HOO.
NGC 40 | Bow-Tie Nebula|Caldwell 2 | pn | 3k 1k 1k 2k | 1x1 | o3: Weak: its central star is cool for a planetary.
NGC 6543 | Cat's Eye Nebula|Caldwell 6 | pn | 2k 4k 1k 2k | 1x1 | o3: The bright core; a very faint outer halo needs long hours.
NGC 7139 | | pn | 2k 2k 0m 0e | 1x1 | o3: About as bright as its Hα.
NGC 1501 | Oyster Nebula | pn | 3k 4k 0k 1k | 1x1
Sh2-224 | | snr | 1k 1k 1k 0e | 50x50
CTB 1 | Medulla Nebula|Abell 85|PN A66 85 | snr | 2k 2k 2k 0e | 40x35 | o3: The shell stands out, but it's faint.
HFG1 | PN HFG 1|PK 136+05.1 | pn | 2k 2k 1k 0e | 20x20

# ---- Cygnus, Lyra, Vulpecula, Lacerta, Cepheus border ----
NGC 7000 | North America Nebula|Sh2-117|Caldwell 20|Cygnus Wall | hii | 4k 2k 2k 2e | 120x100 | o3: Some, mostly round the Cygnus Wall. | s2: Clear along the Wall and the dark edges.
IC 5070 | Pelican Nebula | hii | 4k 2k 3k 1k | 60x50 | s2: Strong along the Pelican's bright front.
NGC 6960 | Veil Nebula|NGC 6992|NGC 6995|NGC 6979|Pickering's Triangle|Sh2-103|Cygnus Loop|Eastern Veil|Western Veil|Network Nebula|Witch's Broom|Bat Nebula | snr | 4k 4k 3k 1k | 210x160 | o3: As bright as Hα, often just outside it. | s2: Strong, as in every supernova remnant.
NGC 6888 | Crescent Nebula|Sh2-105|Caldwell 27 | wr | 4k 3k 2k 1k | 18x13 | o3: A shell just outside the Hα: give it plenty of time.
IC 1318 | Sadr Region|Butterfly Nebula|Sh2-108|Gamma Cygni Nebula | hii | 4k 1k 3k 1k | 240x180 | o3: Faint, in patches.
Sh2-101 | Tulip Nebula | hii | 4k 2k 2k 1k | 16x9 | o3: Some, with the blue arc of the Cygnus X-1 shock nearby.
NGC 6914 | | mix | 3k 0k 1k 3k | 10x10 | bb: Blue reflection among red Hα.
Sh2-112 | | hii | 3k 2k 2k 1k | 15x15 | o3: A fairly bright patch in the middle, round its O star.
Sh2-115 | | hii | 3k 1k 2k 1k | 40x30
Sh2-119 | | hii | 3k 1k 2k 1k | 60x60 | o3: Weaker than Hα but shows in a few hours.
Sh2-106 | Celestial Snow Angel | hii | 3k 1m 2m 1k | 3x1
Sh2-86 | NGC 6820 | hii | 3k 1k 2k 1k | 40x30 | o3: Very weak in pictures; SII is the stronger second filter.
Sh2-88 | | hii | 3k 1k 1k 1k | 18x6
NGC 7026 | | pn | 3k 3k 1k 0k | 1x1
NGC 6826 | Blinking Planetary|Caldwell 15 | pn | 3e 4k 0k 2k | 1x1
M57 | NGC 6720|Ring Nebula | pn | 3k 4k 1k 2k | 4x3 | ha: The red outer ring, and very faint loops beyond. | o3: The blue-green inside. | s2: Faint, only in the outer edge of the ring.
M27 | NGC 6853|Dumbbell Nebula | pn | 3k 4k 2k 2k | 8x6 | ha: The bright wings, and a faint outer halo. | o3: The apple-core shape.
NGC 6781 | Snowglobe Nebula | pn | 3k 3k 1k 1k | 2x2 | s2: Weak; the rim is much brighter in NII.
NGC 7008 | Fetus Nebula | pn | 3k 3k 1k 1k | 2x1
NGC 7048 | | pn | 3k 4k 1k 1k | 1x1 | o3: The strongest line, about two and a half times its Hα.
NGC 7662 | Blue Snowball|Caldwell 22 | pn | 3m 4k 0k 2k | 1x1
M1 | NGC 1952|Crab Nebula|Sh2-244 | snr | 4k 3k 3k 2k | 7x5 | bb: A blue glow of its own (synchrotron light) under the filaments. | tip: SHO for the filaments, RGB for the blue glow.
NGC 6857 | Sh2-100 | hii | 3m 2k 1e 1k | 5x5
Sh2-104 | | hii | 3k 1k 2k 1k | 7x7
NGC 6842 | Sh2-95 | pn | 3k 3k 0k 0k | 1x1
G65.3+5.7 | SNR G065.3+05.7 | snr | 1k 2k 1k 0e | 270x200 | s2: As bright as Hα in the shocked filaments; OIII is still the best filter.

# ---- Sagittarius, Scorpius, Serpens, Ophiuchus, Scutum, Aquila ----
M8 | NGC 6523|Lagoon Nebula|Sh2-25|RCW 146 | hii | 4k 3k 2k 3k | 90x40 | o3: Bright in the middle, round the Hourglass. | s2: Weak, about a tenth of the Hα; least round the Hourglass.
M20 | NGC 6514|Trifid Nebula|Sh2-30|RCW 147 | mix | 3k 2k 1k 3k | 28x28 | bb: The blue reflection half is broadband only.
M16 | NGC 6611|Eagle Nebula|Sh2-49|IC 4703|RCW 165|Pillars of Creation|Star Queen Nebula | hii | 4k 2k 3k 2e | 35x28 | s2: The Pillars of Creation stand out in SII.
M17 | NGC 6618|Omega Nebula|Swan Nebula|Sh2-45|RCW 160|Horseshoe Nebula|Checkmark Nebula | hii | 4k 3k 2k 3k | 46x37
Sh2-54 | | hii | 3k 1k 1k 1k | 140x60
NGC 6559 | | mix | 3k 0e 1e 2e | 15x10
IC 4604 | Rho Ophiuchi Nebula | rn | 1k 0k 0e 4k | 60x25 | bb: Blue, yellow and dark dust round Antares and Rho Oph. | tip: Sh2-9 round Sigma Sco nearby adds red Hα. | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα.
Sh2-27 | Zeta Ophiuchi Nebula | hii | 3k 0k 1k 1k | 600x600 | o3: None to speak of.
Sh2-9 | vdB 104 | hii | 3k 0e 1e 2m | 90x90
IC 4592 | Blue Horsehead Nebula | rn | 1k 0k 0e 2k | 150x90 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα.
NGC 6334 | Cat's Paw Nebula|Sh2-8|RCW 127 | hii | 4k 2e 3e 1k | 35x20
NGC 6357 | Lobster Nebula|War and Peace Nebula|Sh2-11|RCW 131 | hii | 4k 3k 3k 1k | 50x40
IC 4628 | Prawn Nebula | hii | 4k 2k 3k 1k | 90x60
NGC 6302 | Bug Nebula|Butterfly Nebula|Caldwell 69|Sh2-6|RCW 124 | pn | 4k 3k 2k 1k | 2x1 | s2: Weaker than Hα and OIII; mostly in shocked knots out in the lobes.
NGC 6188 | Rim Nebula|Fighting Dragons of Ara|Dragons of Ara | hii | 4k 3k 3k 1k | 60x40 | o3: Brightest along the rim, facing the cluster NGC 6193.
NGC 6164 | Dragon's Egg|RCW 107 | wr | 3k 3e 2e 1k | 6x4 | s2: Mostly in the two bright lobes, like NII.
Sh2-68 | | pn | 2k 3k 1k 0e | 7x7 | s2: Faint but real, about a third of its Hα.
NGC 6751 | Glowing Eye Nebula | pn | 3k 3k 2m 1k | 1x1 | s2: Clear in the [NII]-bright knots round the rim.
NGC 7009 | Saturn Nebula|Caldwell 55 | pn | 3k 4k 0k 2k | 1x1 | s2: Only in the small knots at the tips (the ansae).
NGC 7293 | Helix Nebula|Caldwell 63 | pn | 2m 4k 1k 1e | 25x25 | ha: The red outer ring, much of it NII, which a wide Hα filter also passes. | o3: The blue-green middle. | s2: Very faint even after many hours.
NGC 6726 | Corona Australis Nebula|NGC 6727|NGC 6729 | rn | 1k 0k 0e 4e | 60x40

# ---- Southern sky ----
NGC 3372 | Carina Nebula|Eta Carinae Nebula|Caldwell 92|RCW 53|Great Carina Nebula|Great Nebula in Carina | hii | 4k 3k 3e 3k | 120x120 | o3: Strongest round Trumpler 14 and 16 in the middle; fainter over the rest.
NGC 3324 | Gabriela Mistral Nebula | hii | 4k 2e 2e 2e | 16x14
IC 2944 | Running Chicken Nebula|Lambda Centauri Nebula|RCW 62|Thackeray's Globules | hii | 4k 2k 2k 1k | 75x45 | tip: OIII and SII are weak here: give them more time than Hα.
NGC 3576 | Statue of Liberty Nebula|NGC 3579|NGC 3581 | hii | 4k 3k 2k 2e | 20x15
NGC 3603 | RCW 57 | hii | 4k 3k 1k 2e | 12x12 | s2: Very weak: its hot stars leave little SII.
NGC 2070 | Tarantula Nebula|30 Doradus|Caldwell 103 | hii | 4k 4k 2k 3k | 40x25 | o3: Strong across the whole nebula, from its huge cluster of hot stars.
NGC 2736 | Pencil Nebula|RCW 37 | snr | 3k 3e 3e 1k | 30x7 | tip: Part of the Vela remnant.
Vela SNR | Vela Supernova Remnant | snr | 3k 3k 2k 1k | 480x480
Gum Nebula | Gum 12 | hii | 3k 1e 1e 1k | 2400x2400
RCW 86 | | snr | 2m 1e 2e 0e | 40x40 | o3: Only in the brighter filaments; much of the rim shows Hα alone.
RCW 58 | | wr | 3k 1k 0k 1k | 9x6 | o3: A faint skin just outside the Hα shell: it needs many hours. | s2: Very weak: the red besides Hα is NII.
NGC 5189 | Spiral Planetary|RCW 76 | pn | 3k 4k 2k 1k | 2x1 | s2: In the knotty outer filaments.
NGC 3132 | Eight-Burst Nebula|Southern Ring | pn | 3k 4k 2k 2k | 1x1 | s2: Strong in the outer ring, with NII; the inner shell is mostly OIII.
NGC 2818 | | pn | 3k 4e 2e 1e | 2x1 | s2: Strongest in the tails and knots round the ring, where the gas is shocked.
NGC 3242 | Ghost of Jupiter|Caldwell 59 | pn | 3k 4k 0k 2k | 1x1
NGC 246 | Skull Nebula|Caldwell 56 | pn | 3k 4k 0k 2k | 4x4
NGC 3918 | Blue Planetary | pn | 3k 4k 0k 2k | 1x1

# ---- Planetary nebulae that are OIII bubbles ----
Abell 39 | PN A66 39|PK 047+42.1 | pn | 1k 2k 0k 0e | 3x3 | o3: A thin round shell, almost only OIII.
Abell 7 | PN A66 7 | pn | 1k 2k 0k 0e | 13x13
Jones-Emberson 1 | PN JnEr 1|PK 164+31.1 | pn | 2k 3k 0k 0e | 7x7
NGC 2346 | | pn | 2k 2k 0k 1e | 1x1 | s2: Almost none: about a fifteenth of its Hα.
IC 1295 | | pn | 2k 3k 0k 0k | 2x2 | o3: The faint outer halo is mostly OIII, with a little Hα.
NGC 6210 | Turtle Nebula | pn | 3k 4k 0k 2k | 1x1 | tip: Small and bright: short subs and a long focal length.

# ---- Galaxies with notable Hα (all galaxies are broadband first) ----
M31 | NGC 224|Andromeda Galaxy | gal | 1k 0k 0k 4k | 190x60 | ha: Pink knots of star birth along the arms. | o3: None in the galaxy; a very faint arc beside it needs dozens of hours.
M33 | NGC 598|Triangulum Galaxy | gal | 2k 1k 1k 4k | 70x40 | ha: Many bright knots. | o3: NGC 604, its giant star-forming region, shows OIII.
M101 | NGC 5457|Pinwheel Galaxy | gal | 1k 0k 0k 4k | 29x27 | ha: Bright knots in the arms. | o3: Only in the giant star-forming regions far out, such as NGC 5447 and NGC 5471.
M51 | NGC 5194|Whirlpool Galaxy | gal | 1k 0k 0k 4k | 11x8 | s2: Weak: about a third of the faint Hα, so not worth an SII filter.
M81 | NGC 3031|Bode's Galaxy | gal | 1k 0k 0k 4k | 27x14
M82 | NGC 3034|Cigar Galaxy | gal | 3k 1k 1k 4k | 11x5 | ha: Red plumes blown out of the middle by star birth: well worth Hα. | o3: Weak: a few per cent of the Hα, even in the plumes.
NGC 253 | Sculptor Galaxy|Caldwell 65 | gal | 1k 0k 0k 4k | 27x7
M83 | NGC 5236|Southern Pinwheel|Southern Pinwheel Galaxy | gal | 2k 0t 0t 4k | 13x12
NGC 6946 | Fireworks Galaxy|Caldwell 12 | gal | 2k 0k 1k 3k | 11x10 | s2: Some in the bright knots along the arms, about a quarter of the Hα.
IC 342 | Caldwell 5|Hidden Galaxy | gal | 1e 0k 0k 3k | 21x21 | ha: Many small knots, dimmed by dust in our own Milky Way in front of it.
M106 | NGC 4258 | gal | 2k 0k 0k 4k | 19x8 | ha: Two odd red arms from its active core.
NGC 2403 | Caldwell 7 | gal | 1k 0k 0k 4k | 22x12
M63 | NGC 5055|Sunflower Galaxy | gal | 1k 0k 0k 4k | 13x7
NGC 4631 | Whale Galaxy|Caldwell 32 | gal | 2k 1e 1e 3k | 15x3 | ha: Bright star-forming knots all along the edge-on disc.
NGC 891 | Caldwell 23 | gal | 0k 0k 0k 3k | 14x3
M64 | NGC 4826|Black Eye Galaxy|Sleeping Beauty Galaxy | gal | 1k 0k 0k 4k | 10x5 | ha: Faint knots of star formation round the core, in and near the dark dust band.

# ---- Reflection and dark ----
M45 | Pleiades|Melotte 22|Seven Sisters|Maia Nebula | rn | 0k 0k 0k 3k | 120x120 | bb: Blue starlight on dust, and faint dust all round. | tip: Narrowband shows the stars and nothing else.
IC 2118 | Witch Head Nebula | rn | 1k 0k 0k 3k | 180x60 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα.
vdB 152 | Ced 201 | rn | 0k 0k 0k 3k | 5x5 | ha: Faint Hα filaments in the field round it need very long hours.
NGC 1999 | | rn | 2k 0k 1m 3k | 2x2 | ha: Sits in faint Orion Hα; the Herbig-Haro jets HH 1 and HH 2 just south glow too.
NGC 1435 | Merope Nebula | rn | 0k 0k 0k 4k | 30x30
IC 2169 | | rn | 0k 0k 0k 3k | 20x20 | bb: Blue reflection round several 9th-10th magnitude stars; little gas of its own.
# ---- More galaxies (11 Dec 2026). Hα is their star-forming knots; RGB from how
# they look in well-known pictures (a level lower for big, faint ones). ----
M104 | NGC 4594|Sombrero Galaxy | gal | 0k 0k 0k 3k | 9x4
M65 | NGC 3623 | gal | 0k 0k 0k 3k | 10x3
M66 | NGC 3627 | gal | 1k 0k 0k 3k | 9x4
NGC 3628 | Hamburger Galaxy | gal | 0k 0k 0k 2k | 15x4 | bb: A long, very faint tidal tail needs dark skies and many hours.
M87 | NGC 4486|Virgo A | gal | 0k 0k 0k 3k | 8x7 | bb: The jet shows at long focal lengths in short frames.
M84 | NGC 4374 | gal | 0k 0k 0k 3k | 7x6
M86 | NGC 4406 | gal | 1k 0k 0k 3k | 9x6 | ha: Faint filaments towards NGC 4438, only in very deep Hα.
NGC 4565 | Needle Galaxy|Caldwell 38 | gal | 0k 0k 0k 3k | 16x2
M74 | NGC 628|Phantom Galaxy | gal | 2k 0k 0k 2k | 10x9
M77 | NGC 1068|Cetus A|Squid Galaxy | gal | 1k 2k 0k 3k | 7x6 | bb: A faint outer ring needs long hours. | o3: Bright but small: the active core and its cone, within about 10″ of the middle.
M94 | NGC 4736 | gal | 1k 0k 0k 3k | 11x9 | bb: Its faint outer ring needs dark skies and long hours.
M100 | NGC 4321 | gal | 2k 0k 0k 2k | 7x6
M108 | NGC 3556 | gal | 1e 0t 0t 2k | 9x2
M109 | NGC 3992 | gal | 1e 0t 0t 2k | 8x5
M49 | NGC 4472 | gal | 0k 0k 0k 3k | 10x8
M58 | NGC 4579 | gal | 0k 0k 0k 2k | 6x5
M60 | NGC 4649 | gal | 0k 0k 0k 3k | 7x6 | ha: None in M60; its spiral neighbour NGC 4647 has faint pink knots.
M61 | NGC 4303 | gal | 2k 0k 1k 2k | 7x6 | s2: Some in the bright knots, about a quarter of the Hα.
M88 | NGC 4501 | gal | 0k 0k 0k 2k | 7x4 | tip: Its Hα is redshifted just past a normal 3–7 nm Hα filter, so the filter shows little of it.
M90 | NGC 4569 | gal | 0k 0k 0k 2k | 10x4
M91 | NGC 4548 | gal | 1e 0k 0k 2k | 5x4
M95 | NGC 3351 | gal | 1k 0k 0k 2k | 7x5 | ha: A ring of star-forming knots round the core.
M96 | NGC 3368 | gal | 1k 0k 0k 2k | 8x5
M98 | NGC 4192 | gal | 1k 0k 0k 2k | 10x3
M99 | NGC 4254 | gal | 0k 0k 1k 2k | 5x5 | s2: Weak: about a fifth of the Hα, from its many HII regions. | tip: Its Hα is redshifted just past a normal 3–7 nm Hα filter, so the filter shows little of it.
M105 | NGC 3379 | gal | 0k 0k 0k 3k | 5x5
M110 | NGC 205 | gal | 0k 0k 0k 3k | 22x13
M32 | NGC 221 | gal | 0e 0k 0k 3k | 9x7
NGC 7331 | Caldwell 30|Deer Lick Group | gal | 1k 0k 0k 3k | 10x4
NGC 2841 | | gal | 1k 0k 0k 3k | 8x4
NGC 4216 | | gal | 0k 0k 0k 2k | 8x2
NGC 5128 | Centaurus A|Caldwell 77 | gal | 2k 1k 0k 4k | 26x20 | ha: Star-forming knots along the dust lane, and faint filaments far out along the jet. | o3: Faint filaments far outside the galaxy along the jet: tens of hours.
NGC 4945 | Caldwell 83 | gal | 1k 0k 0k 3k | 20x4
NGC 1365 | Great Barred Spiral Galaxy | gal | 1e 0t 0t 3k | 12x6
NGC 300 | Caldwell 70 | gal | 2k 1k 1k 2k | 22x15 | o3: Some in its bigger HII regions: worth adding for HOO.
NGC 55 | Caldwell 72 | gal | 2k 1k 0k 3k | 32x6 | o3: Clear in the bright star-forming knots, nearly as strong as Hα there.
NGC 2997 | | gal | 2e 0t 0t 2k | 10x7
NGC 1316 | Fornax A | gal | 0k 0k 0k 3k | 12x9 | bb: Faint shells and loops round it in deep frames. | ha: Only weak gas round the dusty centre, mostly NII; no star-forming knots.
Stephan's Quintet | Hickson 92|HCG 92 | gal | 1e 0t 0t 1k | 4x3 | ha: Only foreground NGC 7320's faint knots pass a normal Hα filter.
NGC 4038 | Antennae Galaxies|NGC 4039|Caldwell 60 | gal | 2k 0k 0k 2k | 5x3 | bb: The long, faint tails need dark skies and many hours. | ha: Pink star-forming knots where the two galaxies meet.
NGC 5907 | Splinter Galaxy | gal | 0k 0k 0k 2k | 13x1 | bb: A very faint tidal stream loops round it: tens of hours.
NGC 4244 | Caldwell 26|Silver Needle Galaxy | gal | 1k 1e 0e 2k | 16x2
NGC 4449 | Caldwell 21|Box Galaxy | gal | 3k 1e 1e 2k | 6x4 | ha: A starburst: bright red star-forming knots all over it.
NGC 4395 | | gal | 1k 1k 0k 1k | 13x11 | o3: The star-forming knots are as bright in OIII as in Hα.
NGC 2903 | | gal | 2k 0k 0k 3k | 13x6
NGC 3521 | | gal | 1k 0k 0k 3k | 11x5
NGC 4725 | | gal | 1k 0k 0k 2k | 11x8
NGC 7479 | Caldwell 44 | gal | 0k 0t 0t 2k | 4x3 | tip: Its Hα is redshifted just past a normal 3–7 nm Hα filter, so the filter shows little of it.
NGC 1300 | | gal | 1k 0t 0t 2k | 6x4
NGC 5033 | | gal | 1k 0e 0e 2k | 11x5
NGC 4236 | Caldwell 3 | gal | 1k 0t 0t 1k | 22x7
NGC 6822 | Barnard's Galaxy|Caldwell 57 | gal | 3k 1k 1k 1k | 16x14 | ha: Dozens of red star-forming regions; the brightest (Hubble V and X) are bright. | o3: Its brightest nebulae show OIII too.
IC 1613 | Caldwell 51 | gal | 1k 1e 0t 1k | 16x15 | ha: Faint: its nebulae lie mostly in the north-east. | o3: Only in S3, the nebula round a very hot Wolf-Rayet (WO) star.
NGC 185 | Caldwell 18 | gal | 0k 0t 0t 2k | 12x10
NGC 147 | Caldwell 17 | gal | 0k 0k 0k 1k | 13x8 | ha: No gas left at all: no HI or CO detected.
NGC 4656 | Hockey Stick Galaxy | gal | 1e 1e 0e 2k | 15x3 | o3: Metal-poor: its HII knots are as bright in OIII as in Hα.
NGC 3115 | Caldwell 53|Spindle Galaxy | gal | 0k 0k 0k 3k | 7x3
NGC 5866 | M102 | gal | 0e 0e 0e 3k | 6x3
NGC 3718 | | gal | 0k 0k 0k 2k | 8x4
NGC 2683 | UFO Galaxy | gal | 1e 0k 0k 3k | 9x2 | ha: Faint HII regions along the disc: only in deep Hα.
NGC 247 | Caldwell 62 | gal | 2k 0t 0t 2k | 21x7 | tip: Many add Hα to RGB to bring out the red star-forming knots.
NGC 1097 | Caldwell 67 | gal | 2k 0k 0k 3k | 9x6 | ha: A bright ring of star-forming knots round the core.
NGC 1566 | Spanish Dancer Galaxy | gal | 2e 0k 0k 3k | 8x7
LMC | Large Magellanic Cloud | gal | 4k 3e 2e 4k | 650x550 | ha: Hundreds of nebulae; the Tarantula (30 Doradus) is the brightest. | s2: Strongest in its supernova remnants (N49, N63A, N132D) and nebula edges.
SMC | Small Magellanic Cloud|NGC 292 | gal | 3k 2e 1e 4k | 320x185 | ha: Its nebulae, brightest round NGC 346. | o3: NGC 346 is bright in OIII: hot young stars in thin, metal-poor gas.

# ---- More planetaries (most too small for the survey to read) ----
M97 | NGC 3587|Owl Nebula | pn | 3k 4k 1k 1k | 3.4x3.3 | tip: Shot in HOO more than SHO: there's little SII.
Sh2-290 | Abell 31|PN A66 31 | pn | 2k 2k 1k 0e | 16x15 | tip: Very faint: Hα and OIII for many hours each.
Abell 33 | PN A66 33 | pn | 2k 3k 0k 0e | 4.5x4.5 | bb: A round shell with a bright star on its edge, like a diamond ring.
Abell 35 | Sh2-313|PN A66 35 | pn | 2k 1m 1e 0e | 12x12 | o3: A smaller round glow round the star; the bow shock is mostly Hα. | ha: A bow shock inside a larger, fainter round glow.
Abell 70 | PN A66 70 | pn | 2k 2k 1m 0e | 0.7x0.7 | bb: A galaxy shows through its ring, like a diamond. | s2: Some, with strong [NII]: a type I nebula, rich in nitrogen.
Abell 78 | PN A66 78 | pn | 2k 2k 0k 0e | 1.8x1.8 | o3: The hydrogen-poor knots in the middle shine almost only in OIII.
Sh2-200 | HDW 2|Bear Claw Nebula | pn | 2k 2k 1k 0e | 6x6 | o3: The centre is mostly OIII, with fainter Hα round it. | tip: Very faint: Hα and OIII for 20 hours or more.
Sh2-116 | Abell 71|PN A66 71 | pn | 2m 2k 2k 0e | 2x2 | o3: Clear OIII inside the shell, though it may be an HII region rather than a planetary.
Sh2-176 | | pn | 1k 0m 0m 0e | 10x10 | tip: Faint and mostly Hα; it barely shows in RGB.
NGC 6309 | Box Nebula | pn | 3k 4k 0k 1k | 1.1x0.5 | o3: About twice Hα: shoot OIII first.
NGC 2371 | NGC 2372 | pn | 3k 4k 1k 1k | 1.2x0.9 | s2: Only in the two dense knots at the ends. | o3: Brighter than Hα in both lobes. | s2: Only in the two dense knots at the ends.
IC 418 | Spirograph Nebula | pn | 3k 2k 0k 2k | 0.2x0.2 | o3: Inner shell; slowly brightening as its central star heats up.
IC 4406 | Retina Nebula | pn | 3k 4k 1k 1k | 1.7x0.7 | o3: Fills the inside; Hα and NII mark the edges and dark lanes. | tip: NII is stronger than Hα here: a wide Hα filter takes both.
NGC 6369 | Little Ghost Nebula | pn | 3k 4k 0k 1k | 0.5x0.5 | o3: Several times brighter than Hα across the whole ring.
NGC 6445 | | pn | 3k 4k 2k 1k | 0.6x0.5 | s2: Unusually strong SII and NII for a planetary, round the ring. | o3: Two to three times brighter than Hα. | s2: Unusually strong SII and NII for a planetary, round the ring.
NGC 6537 | Red Spider Nebula | pn | 3k 3e 1e 0k | 0.2x0.2
NGC 2438 | | pn | 3k 3k 1k 1k | 1.3x1.3 | bb: In front of the open cluster M46.
NGC 2022 | | pn | 3k 3k 0k 1k | 0.3x0.3
IC 289 | | pn | 3k 3k 0e 0k | 0.6x0.5
NGC 4361 | | pn | 3k 3k 0k 1k | 1.9x1.9
NGC 6905 | Blue Flash Nebula | pn | 3k 4k 1k 1k | 0.7x0.5 | s2: Only in the small knots at the two ends.
NGC 6563 | | pn | 3k 4k 1k 0k | 0.8x0.6
NGC 5882 | | pn | 3k 4k 0k 1k | 0.2x0.2
IC 5148 | Spare Tyre Nebula | pn | 2k 3k 0e 1e | 2x2 | tip: Faint: plan on many hours of OIII.

# ---- More supernova remnants and emission ----
Puppis A | SNR G260.4-03.4 | snr | 2k 2e 1e 0e | 60x50 | tip: Faint: tens of hours in Hα and OIII. | ha: Faint filaments of its own, against the brighter Hα of the Vela remnant and Gum Nebula round it.
W50 | Manatee Nebula|SNR G039.7-02.0 | snr | 2k 1k 1k 0e | 120x60 | s2: Shocked filaments: SII about twice Hα in spectra, brightest to the east. | tip: NII is about three times Hα in the filaments: a wide Hα filter takes both.
CTA 1 | SNR G119.5+10.2 | snr | 1k 1k 1e 0e | 100x100 | tip: Very faint Hα and OIII filaments: tens of hours.
G156.2+5.7 | SNR G156.2+05.7 | snr | 1k 1k 1k 0e | 110x110 | tip: One of the faintest remnants: very long Hα. | s2: Only in brighter patches; the long outer filaments are Hα only.
Sh2-114 | Flying Dragon Nebula | hii | 2k 0k 1k 0e | 60x30 | o3: Almost none, so SHO pictures come out yellow. | tip: Hα and SII (an HSO palette) rather than OIII.
Simeis 57 | Propeller Nebula|DWB 111 | hii | 3k 1k 2k 1k | 60x30 | o3: Weak, mostly in one patch east of the main body.
NGC 1579 | Northern Trifid Nebula|Northern Trifid | mix | 3k 0k 0m 3e | 10x8
RCW 49 | Gum 29 | hii | 4k 3e 2e 1e | 90x60
NGC 2035 | Dragon's Head Nebula | hii | 3k 2e 1k 1e | 10x8 | bb: In the Large Magellanic Cloud. | tip: Little SII here: HOO suits it.
NGC 2014 | | hii | 3k 2e 2k 1k | 5x5 | bb: In the Large Magellanic Cloud. | s2: Strong: parts of the bubble are shock-heated.
NGC 1763 | N11|Bean Nebula | hii | 4k 3k 2k 1k | 5x5 | bb: In the Large Magellanic Cloud. | o3: As bright as Hα in the core, round the O3 stars of LH 10.

# ---- More reflection ----
NGC 2023 | vdB 52 | rn | 2k 0k 1k 3k | 10x10 | ha: The Hα is from IC 434 beside it.
NGC 1788 | | rn | 2k 0k 0k 3k | 8x8 | ha: Faint red glow round the blue in deep pictures.
IC 447 | | rn | 1k 0k 0k 3k | 25x20
IC 446 | | rn | 1k 0k 0k 3e | 5x4
vdB 1 | | rn | 0k 0k 0k 2k | 5x5
vdB 14 | | rn | 1k 0k 0k 2k | 10x10 | ha: No gas of its own: the sky round it glows faintly in Hα.
vdB 15 | | rn | 0k 0k 0k 2k | 10x10 | ha: No gas of its own: a faint Hα glow in the field round it.
vdB 123 | | rn | 0k 0k 0k 2k | 10x10
vdB 126 | | rn | 0k 0k 0k 2k | 3x3
vdB 31 | | rn | 0k 0k 0k 2k | 5x5
IC 4603 | | rn | 0k 0k 0k 3k | 20x15
IC 4601 | | rn | 0k 0k 0k 3k | 20x10
IC 5076 | | rn | 1k 0k 0k 3k | 7x7
IC 1287 | | rn | 1k 0k 0k 2k | 20x20
IC 2087 | | rn | 0k 0k 0k 2k | 4x4
IC 2631 | | rn | 0k 0k 0k 3e | 7x7
NGC 1555 | Hind's Variable Nebula|Sh2-238 | rn | 1k 0k 0k 2k | 1x1 | bb: Changes brightness over months, with T Tauri. | ha: Faint knots from T Tauri's outflow (HH 155) in the reflection glow.
NGC 2261 | Hubble's Variable Nebula|Caldwell 46 | rn | 2k 0k 0k 3e | 2x1 | bb: Changes shape over weeks, with R Monocerotis. | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα.
NGC 2245 | | rn | 1k 0k 0k 3m | 2x2 | ha: No gas of its own: the Mon R1 field round it glows faintly in Hα.
NGC 2170 | | rn | 1k 0k 0k 3k | 3x3
NGC 5367 | | rn | 0m 0k 0k 2e | 4x4 | bb: With the cometary globule CG 12.
LBN 777 | Baby Eagle Nebula | rn | 0k 0k 0k 1k | 20x20 | bb: Faint dust and reflection: dark skies and long hours.

# ---- Dark clouds: RGB is how well the dust shows against the stars and sky
# behind it; Hα is any glow behind or round it. ----
LDN 1251 | | dark | 0k 0k 0k 3k | 50x20 | bb: Thick dust with small red Herbig-Haro objects, and faint dust (IFN) round it.
LDN 1235 | Shark Nebula | dark | 0k 0k 0k 3k | 60x30 | bb: Faint dust and small reflection nebulae: dark skies and long hours.
B150 | LDN 1082|Seahorse Nebula | dark | 0k 0k 0k 2k | 60x20
LDN 673 | | dark | 0k 0k 0k 3k | 60x40 | bb: Dark lanes against a rich Milky Way star field.
B72 | Snake Nebula | dark | 0k 0k 0k 3k | 15x15
B143 | Barnard's E|B142 | dark | 0k 0k 0k 3k | 60x40
LDN 1622 | Boogeyman Nebula | dark | 3k 0k 1k 3k | 20x10 | ha: Red Hα from Barnard's Loop all round it.
Pipe Nebula | B59|B65|B66|B67|B78 | dark | 0k 0k 0k 3k | 400x120
B68 | | dark | 0k 0k 0k 3k | 4x4
B86 | Ink Spot Nebula | dark | 1k 0k 0k 3k | 5x5 | bb: Beside the open cluster NGC 6520. | ha: The Milky Way behind and round it glows faintly in Hα.
B92 | | dark | 2k 0t 0t 3k | 12x6 | bb: Against the Small Sagittarius Star Cloud (M24). | ha: The Milky Way behind and round it glows clearly in Hα.
B361 | | dark | 1k 0k 0k 3k | 20x20 | bb: A round dark cloud against the Cygnus Milky Way.
LDN 1495 | | dark | 0k 0k 0k 2k | 60x30 | bb: Part of the Taurus dark clouds: faint dust needs dark skies.
B7 | | dark | 0k 0k 0k 2m | 20x20 | bb: Part of the Taurus dark clouds: faint dust needs dark skies.
B10 | | dark | 0k 0k 0k 2m | 10x10 | bb: Part of the Taurus dark clouds: faint dust needs dark skies.
B22 | | dark | 0k 0k 0k 3k | 120x60 | bb: Part of the Taurus dark clouds: faint dust needs dark skies.
LDN 183 | | dark | 0k 0k 0k 2k | 20x20 | bb: A lone cloud high above the Milky Way, with faint dust round it.
LDN 1228 | | dark | 0k 0k 0k 2k | 30x20
LDN 1155 | LDN 1157|LDN 1148 | dark | 0k 0k 0k 3k | 40x30 | bb: Part of the Cepheus Flare: faint dust needs dark skies and long hours.
LDN 1780 | | dark | 0k 0k 0k 2k | 40x30 | bb: A dust cloud far from the Milky Way, faintly lit red and blue.
LDN 1616 | | dark | 2k 0k 1m 2k | 20x10 | ha: Its rim glows in Hα.
# ---- The rest of Messier's list (11 Dec 2026): clusters have no gas of their
# own; RGB from their brightness. Notes where a cluster sits in a glowing field. ----
M2 | NGC 7089 | gc | 0k 0k 0k 3k | 16x16
M3 | NGC 5272 | gc | 0k 0k 0k 3k | 18x18
M4 | NGC 6121 | gc | 1k 0t 0t 3k | 36x36 | bb: Near Antares, at the edge of the coloured Rho Ophiuchi dust. | ha: No gas of its own: the Milky Way behind it glows faintly in Hα.
M5 | NGC 5904 | gc | 0k 0k 0k 3k | 23x23
M9 | NGC 6333 | gc | 0k 0k 0k 3k | 12x12
M10 | NGC 6254 | gc | 0k 0k 0k 3k | 20x20
M12 | NGC 6218 | gc | 0k 0k 0k 3k | 16x16
M13 | NGC 6205|Great Hercules Cluster | gc | 0k 0k 0k 3k | 20x20 | bb: The small galaxy NGC 6207 is in the same field.
M14 | NGC 6402 | gc | 0k 0k 0k 3k | 11x11
M15 | NGC 7078 | gc | 0k 0k 0k 3k | 18x18 | o3: A tiny planetary nebula (Pease 1) inside it, only at long focal lengths.
M19 | NGC 6273 | gc | 0k 0k 0k 3k | 17x17
M22 | NGC 6656|Great Sagittarius Cluster | gc | 0k 0k 0k 3k | 32x32
M28 | NGC 6626 | gc | 0k 0k 0k 3k | 11x11
M30 | NGC 7099 | gc | 0k 0k 0k 3k | 12x12
M53 | NGC 5024 | gc | 0k 0k 0k 3k | 13x13 | bb: NGC 5053, a fainter globular, is a degree away.
M54 | NGC 6715 | gc | 0k 0k 0k 3k | 12x12
M55 | NGC 6809 | gc | 0k 0k 0k 3k | 19x19
M56 | NGC 6779 | gc | 0k 0k 0k 3k | 9x9
M62 | NGC 6266 | gc | 1k 0t 0t 3k | 15x15 | ha: No gas of its own: the Milky Way behind it glows faintly in Hα.
M68 | NGC 4590 | gc | 0k 0k 0k 3k | 11x11
M69 | NGC 6637 | gc | 0k 0k 0k 3k | 10x10
M70 | NGC 6681 | gc | 0k 0k 0k 3k | 8x8
M71 | NGC 6838 | gc | 0k 0k 0k 3k | 7x7
M72 | NGC 6981 | gc | 0k 0k 0k 2k | 7x7
M75 | NGC 6864 | gc | 0k 0k 0k 2k | 7x7
M79 | NGC 1904 | gc | 0k 0k 0k 3k | 10x10
M80 | NGC 6093 | gc | 1k 0t 0t 3k | 10x10 | ha: No gas of its own: the Milky Way behind it glows faintly in Hα.
M92 | NGC 6341 | gc | 0k 0k 0k 3k | 14x14
M107 | NGC 6171 | gc | 2k 0k 0k 3k | 13x13 | ha: No gas of its own: the Milky Way behind it glows clearly in Hα.
M6 | NGC 6405|Butterfly Cluster | oc | 1k 0t 0t 4k | 25x25 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M7 | NGC 6475|Ptolemy Cluster | oc | 1k 0t 0t 4k | 80x80 | bb: Against a rich Milky Way field with dark lanes. | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M11 | NGC 6705|Wild Duck Cluster | oc | 1k 0k 0k 3k | 14x14 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M18 | NGC 6613 | oc | 1m 0t 0t 3k | 9x9 | ha: No gas of its own: the field glows in Hα, with the Omega Nebula (M17) just north.
M21 | NGC 6531 | oc | 2e 0t 0t 3k | 13x13 | ha: The faint red glow round it belongs to the Trifid (M20) region beside it.
M23 | NGC 6494 | oc | 1k 0t 0t 3k | 27x27 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M24 | IC 4715|Sagittarius Star Cloud|Small Sagittarius Star Cloud | oc | 3k 0t 0t 4k | 90x60 | ha: Faint Hα patches across it. | bb: Dark clouds B92 and B93 and the cluster NGC 6603 in front.
M25 | IC 4725 | oc | 1k 0t 0t 4k | 32x32 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M26 | NGC 6694 | oc | 0k 0k 0k 3k | 15x15
M29 | NGC 6913 | oc | 2k 0k 1k 3k | 7x7 | ha: In the Hα glow of the Cygnus Milky Way round Sadr.
M34 | NGC 1039 | oc | 0k 0k 0k 3k | 35x35
M35 | NGC 2168 | oc | 0k 0k 0k 3k | 28x28 | bb: The older, redder cluster NGC 2158 is beside it.
M36 | NGC 1960|Pinwheel Cluster | oc | 1k 0k 0k 3k | 12x12 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M37 | NGC 2099|Salt and Pepper Cluster | oc | 0k 0k 0k 3k | 24x24
M38 | NGC 1912|Starfish Cluster | oc | 1k 0k 0k 3k | 21x21 | bb: The small cluster NGC 1907 is beside it. | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M39 | NGC 7092 | oc | 1k 0k 0k 4k | 32x32 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M40 | Winnecke 4 | oc | 0k 0k 0k 2k | 1x1 | bb: A double star, not a cluster; the galaxy NGC 4290 is nearby.
M41 | NGC 2287 | oc | 0k 0k 0k 4k | 38x38
M44 | NGC 2632|Beehive Cluster|Praesepe | oc | 0k 0k 0k 4k | 95x95
M46 | NGC 2437 | oc | 0k 0k 0k 3k | 27x27 | bb: The planetary nebula NGC 2438 sits in front of it.
M47 | NGC 2422 | oc | 0k 0k 0k 4k | 30x30
M48 | NGC 2548 | oc | 0k 0k 0k 3k | 54x54
M50 | NGC 2323 | oc | 0k 0k 0k 3k | 16x16
M52 | NGC 7654 | oc | 1k 0k 0k 3k | 13x13 | bb: The Bubble Nebula is about half a degree away: a wide frame catches both.
M67 | NGC 2682 | oc | 0k 0k 0k 3k | 30x30
M73 | NGC 6994 | oc | 0k 0k 0k 2k | 3x3 | bb: Four stars, not a real cluster.
M93 | NGC 2447 | oc | 0k 0k 0k 3k | 22x22
M103 | NGC 581 | oc | 0k 0k 0k 3k | 6x6
M59 | NGC 4621 | gal | 0k 0k 0k 3k | 5x3
M85 | NGC 4382 | gal | 0k 0k 0k 3k | 7x5
M89 | NGC 4552 | gal | 0k 0k 0k 3k | 5x5 | bb: Faint shells round it in very deep frames.
# ---- Sharpless regions the survey can't read live (11 Dec 2026): compact
# ones of 1-2'. The survey's box dilutes them and its peak picks up star
# residue, so each level sits between the two (at most one above the box
# reading, two for Hα), marked "from type". ----
Sh2-57 |  | hii | 2m 0m 1m 1t | 2x2
Sh2-61 |  | hii | 2m 0k 1k 0t | 2x2 | tip: The bright knot is round the star AS 310, 7′ east of the Sharpless position.
Sh2-83 |  | hii | 3k 2k 0k 1t | 2x2 | o3: High excitation, but thick dust dims the OIII about five times.
Sh2-93 |  | hii | 4k 1m 2m 1t | 1x1
Sh2-120 |  | hii | 3m 0m 1m 1t | 1x1
Sh2-121 |  | hii | 3m 1m 1m 1t | 1x1
Sh2-127 |  | hii | 3m 1k 1k 1t | 2x2
Sh2-128 | |Abell 77 | hii | 3m 2k 1k 1t | 1x1 | o3: Some, from its O star: about a fifth of its Hα through the dust.
Sh2-138 |  | hii | 3m 0m 1m 1t | 1x1
Sh2-146 |  | hii | 3m 1m 1m 1t | 2x2
Sh2-147 |  | hii | 2m 0k 1m 1t | 2x2
Sh2-148 |  | hii | 4m 1m 3m 1t | 2x2
Sh2-149 |  | hii | 3m 0m 2m 1t | 1x1
Sh2-152 |  | hii | 4m 2k 3k 1t | 2x2 | o3: Some, from its O8.5 star, though dust dims it.
Sh2-156 |  | hii | 4k 1k 2k 1k | 2x2
Sh2-167 |  | hii | 2m 0m 1m 1t | 2x2
Sh2-172 |  | hii | 2k 0m 2m 0t | 1x1
Sh2-175 |  | hii | 3m 0k 2k 1t | 2x2
Sh2-179 | PN BV 2 | pn | 2k 2k 2m 0e | 1x1
Sh2-182 |  | hii | 1m 0m 0m 0t | 2x2
Sh2-186 |  | hii | 1m 0k 0e 0e | 1x1
Sh2-189 | Abell 3|PN A66 3 | pn | 2k 3k 1m 0m | 2x2 | o3: OIII as bright as its Hα, or brighter.
Sh2-191 | Maffei 1 | gal | 0e 0e 0e 2m | 2x2
Sh2-192 |  | hii | 2m 0e 1e 0e | 1x1
Sh2-193 |  | hii | 2m 0e 1e 0e | 2x2
Sh2-194 |  | hii | 3m 0m 2m 1t | 2x2 | tip: Almost no OIII: Hα with SII works best.
Sh2-208 |  | hii | 2m 0k 1k 0t | 1x1
Sh2-211 |  | hii | 3m 1m 2m 1t | 2x2 | tip: The nebula lies 3.6′ south of the Sharpless position, round its O9 stars.
Sh2-213 |  | hii | 2m 1m 1m 0t | 1x1
Sh2-215 |  | hii | 2m 1k 1m 1t | 2x2 | o3: Faint but real: listed in HASH as a planetary nebula (Pa 167).
Sh2-233 |  | hii | 3k 0k 2m 1t | 2x2 | tip: The nebula lies round its B0.5 star, 4′ north-west of the Sharpless position.
Sh2-256 |  | hii | 3m 0k 2k 1t | 1x1
Sh2-258 |  | hii | 1m 0k 1k 0t | 1x1
Sh2-259 |  | hii | 2k 0k 1m 0t | 2x2 | tip: The nebula is 2.5′ west of the Sharpless position.
Sh2-266 |  | hii | 2m 0k 1e 0t | 1x1
Sh2-270 |  | hii | 3m 0k 1k 1t | 1x1
Sh2-271 |  | hii | 4m 0k 2k 1t | 2x2
Sh2-272 |  | hii | 4m 1m 3m 1t | 1x1 | ha: A small bright knot about 2′ north-west of the catalogue position.
Sh2-285 |  | hii | 3m 0e 2e 1e | 1x1
Sh2-288 |  | hii | 3m 2e 1e 1e | 1x1 | o3: Unusually strong for a region this far out in the Galaxy.
Sh2-299 |  | hii | 2m 0m 2m 1t | 1x1
Sh2-71 | PN G035.9-01.1 | pn | 2k 2k 1k 1e | 2x1.5 | tip: Small and complex: a long focal length and HOO.
Sh2-78 | CTSS 3 | pn | 2k 2k 0m 0e | 12x12 | tip: Very faint: about 20 hours of Hα and OIII.
Sh2-52 | Abell 65|PN A66 65 | pn | 2k 2k 0t 0e | 2x2 | o3: The outer shell shows only in OIII.
# ---- Caldwell objects not listed above (11 Dec 2026). Clusters: RGB from the
# NGC 2000.0 magnitude. Galaxies: Hα from the 11HUGS or Herschel Reference
# Survey Hα equivalent width where measured ("known"), else from type. ----
NGC 869 | Double Cluster|NGC 884|h Persei|Chi Persei|Caldwell 14 | oc | 0k 0k 0k 4k | 60x30 | bb: Two clusters side by side, with many red giants among the blue stars.
Melotte 25 | Hyades|Caldwell 41 | oc | 0k 0k 0k 4k | 330x330 | tip: Too big for most rigs: a wide lens or a mosaic.
NGC 2244 | NGC 2239|Caldwell 50 | oc | 4k 3k 3k 3k | 24x24 | ha: The cluster in the middle of the Rosette Nebula: frame the whole nebula.
NGC 1275 | Perseus A|Caldwell 24 | gal | 0k 0t 0t 1k | 2.2x1.7 | ha: Famous filaments, but redshifted to 668 nm: a normal Hα filter misses them. | bb: In the Perseus galaxy cluster: many small galaxies in the field. | tip: Its lines are redshifted to 668 nm (Hα) and 510 nm (OIII): normal NB filters miss them.
NGC 4889 | Caldwell 35 | gal | 0e 0t 0t 1k | 3x2 | bb: The brightest galaxy of the Coma Cluster: a field full of small galaxies. | tip: Redshifted: its Hα is at 671 nm, outside an Hα filter. Broadband only.
NGC 2867 | Caldwell 90 | pn | 3k 4m 0m 2k | 0.2x0.2 | tip: Tiny: long focal lengths only.
NGC 3195 | Caldwell 109|Southern Owl Nebula | pn | 3k 3m 1m 1m | 0.6x0.6 | tip: Small: long focal lengths only.
Coalsack | Coalsack Nebula|Caldwell 99 | dark | 1m 0k 0k 4e | 420x300 | bb: Dust seen against the bright southern Milky Way: dark to the eye. The Jewel Box is on its edge. | ha: No gas of its own: the Milky Way round it glows in Hα. | tip: About 6° across: a camera lens or a mosaic.
NGC 188 | Caldwell 1 | oc | 0k 0k 0k 2k | 14x14
NGC 559 | Caldwell 8 | oc | 1k 0k 0t 2k | 4x4 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
NGC 663 | Caldwell 10 | oc | 0k 0k 0k 3k | 16x16
NGC 457 | Owl Cluster|ET Cluster|Caldwell 13 | oc | 0k 0k 0k 3k | 13x13
NGC 7243 | Caldwell 16 | oc | 0k 0k 0k 3k | 21x21
NGC 2419 | Intergalactic Wanderer|Caldwell 25 | gc | 0k 0k 0k 2k | 4.1x4.1
NGC 752 | Caldwell 28 | oc | 0k 0k 0k 3k | 50x50
NGC 5005 | Caldwell 29 | gal | 1k 0t 0t 2k | 5.8x2.8
NGC 4559 | Caldwell 36 | gal | 2k 0k 0k 2k | 10.7x4.4
NGC 6885 | Caldwell 37 | oc | 0k 0k 0k 3k | 7x7
NGC 3626 | Caldwell 40 | gal | 1e 0e 0t 2k | 2.7x1.9
NGC 7006 | Caldwell 42 | gc | 0k 0k 0k 2k | 2.8x2.8
NGC 7814 | Little Sombrero|Caldwell 43 | gal | 0k 0k 0k 2k | 5.5x2.3
NGC 5248 | Caldwell 45 | gal | 2k 0k 1e 2k | 6.2x4.5 | ha: A bright ring of star formation round the core.
NGC 6934 | Caldwell 47 | gc | 0k 0k 0k 2k | 5.9x5.9
NGC 2775 | Caldwell 48 | gal | 1k 0k 0k 2k | 4.3x3.3 | ha: Only a faint ring of small HII regions round the smooth core.
NGC 4697 | Caldwell 52 | gal | 0t 0t 0t 2k | 7.2x4.7
NGC 2506 | Caldwell 54 | oc | 0k 0k 0k 3k | 7x7
NGC 2360 | Caroline's Cluster|Caldwell 58 | oc | 0k 0k 0k 3k | 13x13
NGC 5694 | Caldwell 66 | gc | 0k 0k 0k 2k | 3.6x3.6
NGC 2477 | Caldwell 71 | oc | 2k 0t 0t 3k | 27x27 | ha: No gas of its own: the Milky Way round it glows clearly in Hα.
NGC 1851 | Caldwell 73 | gc | 0k 0k 0k 3k | 11x11
NGC 6124 | Caldwell 75 | oc | 0k 0k 0k 3k | 29x29
NGC 6541 | Caldwell 78 | gc | 1k 0t 0t 3k | 13.1x13.1 | ha: No gas of its own: the Milky Way behind it glows faintly in Hα.
NGC 3201 | Caldwell 79 | gc | 1k 0t 0t 3k | 18.2x18.2 | ha: No gas of its own: the Milky Way behind it glows faintly in Hα.
NGC 5139 | Omega Centauri|Caldwell 80 | gc | 0k 0k 0k 4k | 36.3x36.3 | bb: The biggest and brightest globular in the sky.
NGC 6352 | Caldwell 81 | gc | 1k 0t 0t 2k | 7.1x7.1 | ha: No gas of its own: the Milky Way behind it glows faintly in Hα.
NGC 6193 | Caldwell 82 | oc | 3k 2e 2e 3k | 15x15 | ha: Lights NGC 6188 next to it: the glow round it is that nebula's. Frame both.
NGC 5286 | Caldwell 84 | gc | 0k 0k 0k 3k | 9.1x9.1
IC 2391 | Omicron Velorum Cluster|Caldwell 85 | oc | 2k 0t 0t 4k | 50x50 | ha: No gas of its own: the Milky Way round it glows clearly in Hα.
NGC 6397 | Caldwell 86 | gc | 0k 0k 0k 3k | 25.7x25.7
NGC 1261 | Caldwell 87 | gc | 0k 0k 0k 2k | 6.9x6.9
NGC 5823 | Caldwell 88 | oc | 0k 0k 0k 3k | 10x10
NGC 6087 | S Normae Cluster|Caldwell 89 | oc | 1k 0t 0t 3k | 12x12 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
NGC 3532 | Wishing Well Cluster|Caldwell 91 | oc | 2k 0t 0t 4k | 55x55 | ha: No gas of its own: the Milky Way round it glows clearly in Hα.
NGC 6752 | Caldwell 93 | gc | 0k 0k 0k 3k | 20.4x20.4
NGC 4755 | Jewel Box|Caldwell 94 | oc | 1k 0t 0t 4k | 10x10 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
NGC 6025 | Caldwell 95 | oc | 1k 0t 0t 3k | 12x12 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
NGC 2516 | Caldwell 96|Southern Beehive | oc | 0k 0k 0k 4k | 30x30
NGC 3766 | Pearl Cluster|Caldwell 97 | oc | 2k 0t 0t 3k | 12x12 | ha: No gas of its own: the Milky Way round it glows clearly in Hα.
NGC 4609 | Caldwell 98 | oc | 2k 0t 0t 3k | 5x5 | bb: On the edge of the Coalsack. | ha: No gas of its own: the Milky Way round it glows clearly in Hα.
NGC 6744 | Caldwell 101 | gal | 1k 0k 0k 2k | 20x13
IC 2602 | Southern Pleiades|Caldwell 102 | oc | 2k 0t 0t 4k | 50x50 | ha: No gas of its own: the Milky Way round it glows clearly in Hα.
NGC 362 | Caldwell 104 | gc | 0k 0k 0k 3k | 12.9x12.9
NGC 4833 | Caldwell 105 | gc | 1k 0t 0t 3k | 13.5x13.5 | ha: No gas of its own: the Milky Way behind it glows faintly in Hα.
NGC 104 | 47 Tucanae|Caldwell 106 | gc | 0k 0k 0k 4k | 30.9x30.9 | bb: The Small Magellanic Cloud is 2.5° away.
NGC 6101 | Caldwell 107 | gc | 0k 0k 0k 2k | 10.7x10.7
NGC 4372 | Caldwell 108 | gc | 1k 0t 0t 3k | 18.6x18.6 | ha: No gas of its own: the Milky Way behind it glows faintly in Hα.
# ---- Abell's planetaries (first pass, 11 Dec 2026): sizes from the Strasbourg-ESO
# catalogue; Hα, OIII and SII from the narrowband survey's peak over each ("measured"),
# or Hα from Frew et al. 2013's flux over its size where the survey can't see it. ----
Abell 1 | PN A66 1 | pn | 2k 1k 1m 0m | 0.78x0.78 | tip: Small: long focal lengths only.
Abell 2 | PN A66 2 | pn | 2k 2k 0k 1m | 0.6x0.6 | tip: Small: long focal lengths only.
Abell 4 | PN A66 4 | pn | 2m 3k 1m 0m | 0.33x0.33 | tip: Small: long focal lengths only.
Abell 5 | PN A66 5 | pn | 2k 1m 0m 0m | 2.12x2.12
Abell 6 | PN A66 6 | pn | 1k 1k 0k 0m | 3.1x3.1
Abell 8 | PN A66 8 | pn | 2k 2k 1k 0m | 1x1
Abell 10 | PN A66 10 | pn | 2k 3k 2k 1m | 0.57x0.57 | tip: Small: long focal lengths only.
Abell 12 | PN A66 12 | pn | 3e 3e 1e 1m | 0.62x0.62 | tip: Right beside the bright star Mu Orionis: its glare is the main problem. Small: long focal lengths only.
Abell 13 | PN A66 13 | pn | 2k 1m 0m 1m | 2.55x2.55 | ha: Mostly [NII] in a wide Hα filter: [NII] is about three times Hα here.
Abell 14 | PN A66 14 | pn | 2k 1k 1k 0m | 0.55x0.55 | tip: Small: long focal lengths only. | ha: Mostly [NII] in a wide Hα filter: [NII] is about six times Hα here.
Abell 15 | PN A66 15 | pn | 2k 2m 0e 1m | 0.57x0.57 | tip: Small: long focal lengths only.
Abell 16 | PN A66 16 | pn | 2k 2k 0m 0m | 1.75x1.75
Abell 18 | PN A66 18 | pn | 2k 1k 0k 1m | 1.22x1.22
Abell 19 | PN A66 19 | pn | 2k 2k 1m 0m | 1.12x1.12
Abell 20 | PN A66 20 | pn | 2k 2k 0m 1m | 1.12x1.12
Abell 22 | PN A66 22 | pn | 2k 2k 0k 1m | 1.4x1.4
Abell 23 | PN A66 23 | pn | 2m 2m 1e 1m | 0.9x0.9 | tip: Small: long focal lengths only.
Abell 24 | PN A66 24 | pn | 2k 1k 0k 1m | 5.92x5.92 | ha: Mostly [NII] in a wide Hα filter: [NII] is about six times Hα here.
Abell 25 | PN A66 25 | pn | 1k 2m 0m 0m | 2.75x2.75
Abell 26 | PN A66 26 | pn | 2m 2m 1m 1m | 0.67x0.67 | tip: Small: long focal lengths only.
Abell 27 | PN A66 27 | pn | 2k 1m 1e 1m | 0.72x0.72 | tip: Small: long focal lengths only. | ha: Mostly [NII] in a wide Hα filter: [NII] is over four times Hα here. | tip: Small: long focal lengths only.
Abell 28 | PN A66 28 | pn | 1k 1m 0m 0m | 4.5x4.5 | tip: Faint: many hours, dark skies.
Abell 29 | PN A66 29 | pn | 1k 1t 1e 0m | 6.67x6.67 | tip: Faint: many hours, dark skies. | ha: Mostly [NII] in a wide Hα filter: [NII] is about six times Hα here. | tip: Faint: many hours, dark skies.
Abell 30 | PN A66 30 | pn | 2k 2k 0k 0m | 2.12x2.12
Abell 34 | PN A66 34 | pn | 1k 2m 0m 0m | 4.83x4.83
Abell 36 | PN A66 36 | pn | 2k 2k 0e 0m | 6.17x6.17
Abell 37 | PN A66 37|IC 972 | pn | 2k 3m 0m 1k | 0.7x0.7 | tip: Small: long focal lengths only.
Abell 38 | PN A66 38 | pn | 2k 2t 2e 0m | 1.53x1.53 | ha: Mostly [NII] in a wide Hα filter: [NII] is about eleven times Hα here.
Abell 40 | PN A66 40 | pn | 2k 2m 1t 1m | 0.57x0.57 | tip: Small: long focal lengths only.
Abell 41 | PN A66 41 | pn | 3k 2m 0m 1m | 0.31x0.31 | tip: Small: long focal lengths only.
Abell 42 | PN A66 42 | pn | 2k 2k 0k 0m | 1x1
Abell 43 | PN A66 43 | pn | 2k 3k 0k 1m | 1.33x1.33
Abell 44 | PN A66 44 | pn | 2k 2m 1e 1m | 0.88x0.88 | tip: Small: long focal lengths only. | ha: Strong NII next to Hα: a wide Hα filter takes both.
Abell 45 | PN A66 45 | pn | 2k 0m 0m 0m | 4.75x4.75 | ha: Mostly [NII] in a wide Hα filter: [NII] is about five times Hα here.
Abell 46 | PN A66 46 | pn | 2k 2k 0k 1m | 1.05x1.05
Abell 47 | PN A66 47 | pn | 2k 0m 0m 0m | 0.27x0.27 | tip: Small: long focal lengths only. | ha: Behind heavy dust: only Hα comes through. | tip: Small: long focal lengths only.
Abell 48 | PN A66 48 | pn | 2k 1k 0k 1m | 0.67x0.67 | tip: Small: long focal lengths only.
Abell 49 | PN A66 49 | pn | 2k 2k 0m 1m | 0.58x0.58 | tip: Small: long focal lengths only.
Abell 50 | PN A66 50|NGC 6742 | pn | 3k 4k 2k 1k | 0.45x0.45 | tip: Small: long focal lengths only. | o3: About four times as bright as Hα.
Abell 51 | PN A66 51 | pn | 2k 2m 0e 1m | 1.12x1.12
Abell 52 | PN A66 52 | pn | 2k 2k 0k 0m | 0.62x0.62 | tip: Small: long focal lengths only.
Abell 53 | PN A66 53 | pn | 2k 2k 1k 1m | 0.52x0.52 | tip: Small: long focal lengths only. | ha: Behind heavy dust: Hα and OIII come through dimmed. | tip: Small: long focal lengths only.
Abell 54 | PN A66 54 | pn | 2k 2k 0k 0m | 0.93x0.93 | tip: Small: long focal lengths only.
Abell 56 | PN A66 56 | pn | 2k 1m 0m 1m | 3.02x3.02
Abell 57 | PN A66 57 | pn | 2k 3k 0k 0m | 0.62x0.62 | tip: Small: long focal lengths only.
Abell 58 | PN A66 58 | pn | 2k 2m 1m 0m | 0.67x0.67 | tip: Small: long focal lengths only.
Abell 59 | PN A66 59 | pn | 2k 2k 2k 1m | 1.45x1.45 | ha: Much of its red light is NII, which a wide Hα filter also passes.
Abell 60 | PN A66 60 | pn | 2k 3k 0m 0m | 1.23x1.23
Abell 61 | PN A66 61 | pn | 2k 2k 0k 0m | 3.33x3.33 | tip: Faint: shot in HOO, with no SII to speak of.
Abell 62 | PN A66 62 | pn | 2k 2k 0m 1m | 2.68x2.68
Abell 63 | PN A66 63 | pn | 2k 2k 1m 1m | 0.67x0.67 | tip: Small: long focal lengths only.
Abell 66 | PN A66 66 | pn | 2k 2k 1e 0m | 4.45x4.45 | tip: OIII fills the middle and Hα the outer ring: give both many hours.
Abell 67 | PN A66 67 | pn | 2k 3k 0k 0m | 1.12x1.12
Abell 68 | PN A66 68 | pn | 2k 2m 0m 1m | 0.63x0.63 | tip: Small: long focal lengths only.
Abell 69 | PN A66 69 | pn | 2k 1k 1m 1m | 0.37x0.37 | tip: Small: long focal lengths only. | ha: Mostly [NII] in a wide Hα filter: [NII] is about five times Hα here.
Abell 72 | PN A66 72 | pn | 2k 3k 1k 0m | 2.12x2.12
Abell 73 | PN A66 73 | pn | 2k 2k 0k 1m | 1.22x1.22
Abell 74 | PN A66 74 | pn | 1k 1k 0k 0m | 13.83x13.83 | tip: Faint: many hours, dark skies.
Abell 75 | PN A66 75|NGC 7076 | pn | 2k 2k 2k 1k | 0.93x0.93 | tip: Small: long focal lengths only.
Abell 79 | PN A66 79 | pn | 2k 3k 2k 1m | 0.9x0.9 | tip: Small: long focal lengths only. | ha: Mostly [NII] in a wide Hα filter: [NII] is about five times Hα here.
Abell 80 | PN A66 80 | pn | 2k 2m 1m 1m | 2.25x2.25 | ha: Mostly [NII] in a wide Hα filter: [NII] is about twice Hα here.
Abell 81 | PN A66 81|IC 1454 | pn | 2k 3k 2m 1k | 0.47x0.47 | tip: Small: long focal lengths only.
Abell 82 | PN A66 82 | pn | 2k 3k 1m 1m | 1.57x1.57
Abell 83 | PN A66 83 | pn | 2k 2m 0m 0m | 0.78x0.78 | tip: Small: long focal lengths only.
Abell 84 | PN A66 84 | pn | 2k 2m 1k 1m | 2x2
Abell 86 | PN A66 86 | pn | 2m 2k 1m 0m | 1.05x1.05
# ---- van den Bergh's reflection nebulae (first pass, 11 Dec 2026): RGB from his
# surface brightness class, the gases from the narrowband survey where it resolves
# them, else the Hα of the sky round them (Finkbeiner). ----
vdB 2 | | rn | 1k 0k 0k 2m | 3.4x3.4 | bb: Lit by BD+64 13 (B5, magnitude 9.50).
vdB 3 | | rn | 0k 0k 0k 2m | 1.8x1.8 | bb: Lit by HD 3037 (K0, magnitude 8.50).
vdB 4 | | rn | 0k 0k 0k 1k | 8.4x8.4 | bb: Lit by BD+61 154 (Beq, magnitude 9.50).
vdB 5 | | rn | 3k 0k 1k 3k | 120x120 | bb: Lit by HD 5394 (B0IV:e, magnitude 2.57).
vdB 6 | | rn | 0k 0k 0k 1m | 1.8x1.8 | bb: Lit by BD+61 315 (B8Ib, magnitude 9.20).
vdB 7 | | rn | 1m 0k 0k 1k | 6.2x6.2 | bb: Lit by HD 17138 (A2V, magnitude 6.50).
vdB 8 | | rn | 0k 0k 0k 4m | 4.6x4.6 | bb: Lit by HD 17443 (A0, magnitude 8.50).
vdB 9 | | rn | 0k 0k 0k 1k | 7.4x7.4 | bb: Lit by HD 17463 (F6Ib-IIv, magnitude 5.96).
vdB 10 | | rn | 1k 0k 0k 1m | 16x16 | bb: Lit by HD 20041 (A0Ia, magnitude 6.00).
vdB 11 | | rn | 2m 0k 1m 2m | 6.2x6.2 | bb: Lit by HD 20798 (B5, magnitude 8.37). | ha: A small patch of real Hα and SII glow sits on the star.
vdB 12 | | rn | 0k 0k 0k 2k | 4.6x4.6 | bb: Lit by HD 21110 (gK4, magnitude 7.00).
vdB 13 | | rn | 0k 0k 0k 1k | 4.6x4.6 | bb: Lit by BD+30 540.
vdB 16 | | rn | 0k 0k 0k 2k | 9x9 | bb: Lit by BD+29 565 (A5, magnitude 9.10).
vdB 17 | | rn | 0k 0k 0m 3m | 8x8 | bb: Lit by BD+30 549 (B8p, magnitude 9.50).
vdB 18 | | rn | 0k 0k 0k 1k | 14.2x14.2 | bb: Lit by HD 22114 (A0, magnitude 7.58).
vdB 19 | | rn | 1k 0k 0k 3k | 5.6x5.6 | bb: Lit by HD 281159 (B5V, magnitude 8.53). | ha: Starlight on dust (a B5 star): the faint Hα round it is the Perseus field's.
vdB 20 | | rn | 0k 0k 0k 2k | 22x22 | bb: Lit by HD 23302 (B6III, magnitude 3.71).
vdB 21 | | rn | 0k 0k 0k 3k | 52x52 | bb: Lit by HD 23408 (B7III, magnitude 3.88).
vdB 22 | | rn | 0k 0k 0k 4k | 52x52 | bb: Lit by HD 23480 (B6IVnn, magnitude 4.18).
vdB 23 | | rn | 0k 0k 0k 2k | 34x34 | bb: Lit by HD 23630 (B7III, magnitude 2.87).
vdB 24 | | rn | 0k 0k 0k 2k | 9x9 | bb: Lit by HD 275877 (A2II+B6, magnitude 8.80).
vdB 25 | | rn | 0k 0k 0k 1m | 8.6x8.6 | bb: Lit by HD 26514 (G5, magnitude 7.50).
vdB 26 | | rn | 0k 0k 0k 2m | 11.4x11.4 | bb: Lit by HD 26676 (B8, magnitude 7.20).
vdB 27 | | rn | 0k 0k 0k 1k | 8.6x8.6 | bb: Lit by HD 283571 (dF8e-dG2e, magnitude 9.10). | ha: No gas of its own: the sky round it glows very faintly in Hα.
vdB 28 | | rn | 1k 0k 0k 2k | 12.4x12.4 | bb: Lit by HD 284419 (dG5e, magnitude 9.40).
vdB 29 | | rn | 0k 0k 0k 2m | 13.6x13.6 | bb: Lit by HD 30378 (B9, magnitude 6.50).
vdB 30 | | rn | 2k 0k 0k 1m | 46x46 | bb: Lit by HD 30614 (O9.5Ia, magnitude 4.30).
vdB 32 | | rn | 0k 0k 0k 1m | 1.8x1.8 | bb: Lit by BD+44 1080 (B5IV, magnitude 9.12).
vdB 33 | | rn | 1k 0k 0k 3k | 1.8x1.8 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by HD 293815 (B9V, magnitude 10.12).
vdB 34 | | rn | 4k 1k 2k 3k | 20x20 | bb: Lit by HD 34078 (O9.5V, magnitude 5.80).
vdB 35 | | rn | 0k 0k 0k 2m | 4x4 | bb: Lit by HD 34033 (G5, magnitude 8.70).
vdB 36 | | rn | 2k 0k 0k 2m | 820x820 | bb: Lit by HD 34085 (B8Ia, magnitude 0.15).
vdB 37 | | rn | 0k 0k 0k 3m | 15.4x15.4 | bb: Lit by HD 34454 (gM5, magnitude 8.20).
vdB 38 | | rn | 3k 0k 2m 2k | 28x28 | bb: Lit by HD 34989 (B1V, magnitude 5.77). | ha: Its B1 star lights a small HII region too: red glow round the blue.
vdB 39 | | rn | 2k 0k 0k 1m | 0.6x0.6 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by HD 243202 (A5, magnitude 9.50).
vdB 40 | | rn | 1k 0k 0k 2m | 0.6x0.6 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by HD 243588 (K0, magnitude 9.00).
vdB 41 | | rn | 0k 0k 0k 1m | 1.2x1.2 | bb: Lit by HD 244068 (F2, magnitude 9.30).
vdB 42 | | rn | 2k 0k 0k 1m | 5.6x5.6 | bb: Lit by HD 36412 (dA7, magnitude 9.46).
vdB 43 | | rn | 1k 0k 0k 3m | 2.2x2.2 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by HD 36471.
vdB 44 | | rn | 2k 0k 0k 1m | 8.6x8.6 | bb: Lit by HD 36540 (B9, magnitude 8.11).
vdB 45 | | rn | 0k 0k 0k 3m | 0.6x0.6 | bb: Lit by HD 245259 (B8, magnitude 9.50).
vdB 46 | | rn | 2k 0k 1m 3k | 1.8x1.8 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by BD-06 1253 (Pec, magnitude 9.30).
vdB 47 | | rn | 0k 0k 0k 1m | 10.2x10.2 | bb: Lit by HD 37387 (gK0, magnitude 7.80).
vdB 48 | | rn | 1k 0k 0k 1m | 28x28 | bb: Lit by HD 37370 (B9, magnitude 7.46).
vdB 49 | | rn | 2k 0k 0k 2m | 42x42 | bb: Lit by HD 37490 (B3IIIe, magnitude 4.50).
vdB 50 | | rn | 2k 0k 0k 3m | 6.2x6.2 | bb: Lit by HD 37674 (B5n, magnitude 7.67).
vdB 51 | | rn | 3k 0k 3m 4m | 10.2x10.2 | bb: Lit by HD 37776 (B2V, magnitude 6.98). | ha: A small HII region of its own round the B2 star, bright in Hα and SII.
vdB 53 | | rn | 1k 0k 0k 1m | 1.8x1.8 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by BD-10 1261.
vdB 54 | | rn | 2k 0t 0t 3m | 1.2x1.2 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by BD-06 1287.
vdB 55 | | rn | 2k 0k 0k 1m | 1.8x1.8 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by HD 38023 (B9, magnitude 8.70).
vdB 56 | | rn | 0k 0k 0k 3m | 1.2x1.2 | bb: Lit by HD 38065 (A0, magnitude 9.00).
vdB 57 | | rn | 2k 0k 0k 4m | 5.2x5.2 | bb: Lit by HD 38087 (B3n, magnitude 8.30).
vdB 58 | | rn | 2k 0k 1m 1m | 1.2x1.2 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by BD-08 1208. | s2: The sky round it glows faintly in SII as well as Hα.
vdB 59 | | rn | 1k 0k 1k 4k | 13.6x13.6 | bb: The same nebula as M78 (NGC 2068).
vdB 60 | | rn | 2k 0k 1m 3k | 8.6x8.6 | bb: The same nebula as NGC 2071, just north of M78.
vdB 61 | | rn | 1k 0k 0k 1m | 1.2x1.2 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by HD 39398 (G5, magnitude 8.60).
vdB 62 | | rn | 2k 0k 0k 2k | 2.8x2.8 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by HD 288313 (K2, magnitude 9.50).
vdB 63 | | rn | 2k 0k 0k 1m | 0.6x0.6 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by HD 288309 (K, magnitude 9.20).
vdB 64 | | rn | 1k 0k 0k 2m | 1.2x1.2 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by BD-14 1294.
vdB 65 | | rn | 1m 0m 1m 3k | 4.6x4.6 | bb: Lit by BD+30 1096.
vdB 66 | | rn | 1k 0k 0k 1m | 1.8x1.8 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by BD-09 1310.
vdB 67 | | rn | 1k 0t 0t 3m | 2.2x2.2 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by BD-06 1415 (B1, magnitude 9.50).
vdB 68 | | rn | 2k 0k 1m 2m | 6.8x6.8 | bb: Lit by HD 42004 (B9, magnitude 9.00). | ha: A small patch of real emission round the star, strong in SII.
vdB 69 | | rn | 1k 0k 1m 2m | 6.2x6.2 | bb: Lit by BD-06 1418 (B8, magnitude 9.00).
vdB 70 | | rn | 2k 0k 1m 1m | 12x12 | bb: Lit by HD 42050 (B3, magnitude 8.50).
vdB 71 | | rn | 2k 0k 1m 1m | 3.4x3.4 | bb: Lit by HD 252680 (B2, magnitude 9.00).
vdB 72 | | rn | 1k 0k 0k 4m | 4.6x4.6 | bb: Lit by HD 42261 (B4, magnitude 9.00).
vdB 73 | | rn | 0k 0k 0t 3m | 2.8x2.8 | bb: Lit by BD-06 1440.
vdB 74 | | rn | 0k 0k 0k 3m | 1.2x1.2 | bb: Lit by BD-06 1444 (B6, magnitude 9.70).
vdB 75 | | rn | 2k 1m 1m 2m | 6.8x6.8 | bb: Lit by HD 43836 (B9II, magnitude 7.50).
vdB 76 | | rn | 0k 0k 0k 2k | 2x2 | bb: Lit by HD 258686 (B8, magnitude 9.30).
vdB 77 | | rn | 1k 0k 0k 2m | 1.8x1.8 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by HD 258749 (B8, magnitude 9.50).
vdB 78 | | rn | 1k 0k 0k 3k | 5.6x5.6 | bb: Lit by HD 258853 (B3, magnitude 8.80).
vdB 79 | | rn | 1k 0k 1m 1m | 5.2x5.2 | bb: Lit by HD 258973 (A2, magnitude 9.40).
vdB 80 | | rn | 2k 0k 1m 2k | 11.4x11.4 | bb: Lit by HD 46060 (B8, magnitude 8.60). | ha: A small knot of real emission sits on the nebula, beside the star.
vdB 81 | | rn | 2k 0k 0k 2m | 36x36 | bb: Lit by HD 46300 (A0Ib, magnitude 4.48).
vdB 82 | | rn | 1k 0k 0k 3m | 6.2x6.2 | bb: Lit by HD 259431 (B6pe, magnitude 8.74).
vdB 83 | | rn | 0m 0t 0t 3m | 0.6x0.6 | bb: Lit by CD-27 3174.
vdB 84 | | rn | 0m 0t 0t 2m | 2.8x2.8 | bb: Lit by CP-27 1408.
vdB 85 | Ced 87|DG 112|IC 2172|NGC 2282 | rn | 2m 0k 2m 2m | 3x3 | ha: A small HII region (BFS 54) round its B2 star, as well as starlight on dust. | bb: Lit by HD 289120 (B3, magnitude 9.30).
vdB 86 | | rn | 1k 0k 0k 2m | 4x4 | bb: Lit by HD 51479 (B8, magnitude 8.20).
vdB 87 | | rn | 3m 1m 2m 3m | 2.8x2.8 | bb: Lit by HD 52329 (B8, magnitude 8.80). | ha: A small knot of real emission sits in the nebula, just east of the star.
vdB 88 | LBN 1030|Sh2-293 | rn | 3k 0k 1m 1m | 14.2x14.2 | bb: Lit by HD 52721 (B3e, magnitude 7.20).
vdB 89 | | rn | 1k 0k 0k 1m | 2.2x2.2 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by BD-12 1748.
vdB 90 | | rn | 2k 0k 1m 1m | 8x8 | bb: Lit by HD 52942 (B3n, magnitude 8.70). | ha: Its own small HII region (Sh2-295) as well as starlight on dust.
vdB 91 | | rn | 1k 0k 0k 1m | 1.8x1.8 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by BD-10 1839.
vdB 92 | | rn | 3k 1m 3m 1m | 4x4 | bb: Lit by BD-11 1763. | ha: The nebula is starlight on dust; the sky round it glows brightly in Hα.
vdB 94 | | rn | 4k 1m 3m 4m | 11.2x11.2 | bb: Lit by HD 53623 (B9, magnitude 8.50). | ha: Its own HII region, Sh2-297, lit by HD 53623 (B0 V); the dust reflects it.
vdB 95 | | rn | 3k 2m 1m 1m | 5.6x5.6 | bb: Lit by HD 53974 (B0.5IV, magnitude 5.38).
vdB 96 | | rn | 2m 0t 0t 2m | 5.6x5.6 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by HD 57281 (B9, magnitude 9.20).
vdB 97 | | rn | 1m 0t 0t 2m | 2.2x2.2 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by BD-16 2003.
vdB 98 | | rn | 1m 0k 0k 2k | 16x16 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by HD 61071 (B5, magnitude 7.30).
vdB 99 | | rn | 2k 0t 0t 2m | 200x200 | ha: Its own HII region, Sh2-1, lit by Pi Scorpii; the dust reflects it. | bb: Lit by HD 143018 (B1V, magnitude 2.89).
vdB 100 | | rn | 1k 0k 0e 2k | 11.4x11.4 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: The bright core of IC 4592, round Nu Scorpii.
vdB 101 | | rn | 0k 0k 0k 1m | 11.4x11.4 | bb: Lit by HD 146834 (K5III, magnitude 6.37).
vdB 102 | | rn | 0k 0k 0k 3m | 14.2x14.2 | bb: Lit by HD 147009 (B9.5V, magnitude 8.08).
vdB 103 | | rn | 0k 0k 0k 2k | 9x9 | bb: Lit by HD 147103 (A0+A0, magnitude 7.30).
vdB 105 | | rn | 0k 0k 0k 3k | 28x28 | bb: Lit by HD 147889 (B2V, magnitude 7.89).
vdB 106 | | rn | 1k 0k 0e 4k | 62x62 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by HD 147933 (B2V+B2V, magnitude 4.61).
vdB 107 | Ced 132|DG 141|LBN 1108 | rn | 2m 0t 0t 2k | 234x234 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by HD 148478 (M1Ib+dB4, magnitude 0.92).
vdB 108 | | rn | 0m 0k 0t 2k | 28x28 | bb: Lit by HD 148605 (B2V, magnitude 4.78).
vdB 109 | | rn | 0k 0k 0k 1k | 36x36 | bb: Lit by HD 150416 (G8II, magnitude 5.30).
vdB 110 | | rn | 0m 0t 0t 2m | 1.2x1.2 | bb: Lit by BD-20 4696.
vdB 111 | | rn | 0k 0k 0k 2m | 12.4x12.4 | bb: Lit by HD 156697 (F0n, magnitude 6.49).
vdB 112 | | rn | 0k 0k 0k 1m | 1.2x1.2 | bb: Lit by BD-05 4524.
vdB 113 | | rn | 2m 0t 0t 1m | 17x17 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by HD 165784 (A2Ia, magnitude 6.80).
vdB 114 | | rn | 1m 0k 0k 1m | 1.2x1.2 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by HD 165811 (A, magnitude 9.10).
vdB 115 | | rn | 2m 0t 0t 3m | 1.8x1.8 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by HD 165872 (B9, magnitude 9.30).
vdB 116 | | rn | 1m 0k 0k 1m | 0.6x0.6 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by HD 166288 (B8, magnitude 9.50).
vdB 117 | | rn | 2m 0t 0t 2m | 2.2x2.2 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by HD 167143 (B8, magnitude 9.10).
vdB 118 | LBN 46 | rn | 2m 0t 0t 3m | 5.2x5.2 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by HD 167638 (B5, magnitude 9.40).
vdB 119 | Ced 157b|DG 150|NGC 6590|Sh2-37 | rn | 2m 0t 0t 4k | 5.6x5.6 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by HD 313095 (B5, magnitude 9.40).
vdB 120 | | rn | 2m 0t 0t 2m | 1.2x1.2 | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα. | bb: Lit by HD 167746 (G5, magnitude 8.80).
vdB 121 | | rn | 1m 0k 0t 1m | 0.6x0.6 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by HD 168418 (B2III, magnitude 9.43).
vdB 122 | | rn | 1k 0k 1m 2m | 1.2x1.2 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by BD-13 4965 (B3n+B0, magnitude 9.30).
vdB 124 | | rn | 1k 0k 0k 3k | 36x36 | bb: Lit by HD 170740 (B2V, magnitude 5.50).
vdB 125 | | rn | 0k 0k 0k 1m | 1.2x1.2 | bb: Lit by HD 182830 (F0, magnitude 8.00).
vdB 127 | | rn | 2k 1m 1m 1m | 66x66 | bb: Lit by HD 187076 (M2II+B, magnitude 3.82). | o3: From Sh2-84 at the east edge of the frame, not the reflection nebula.
vdB 128 | | rn | 3k 0k 1m 2m | 8x8 | bb: Lit by HD 190603 (B1.5Ia, magnitude 5.63).
vdB 129 | | rn | 0k 0k 0k 1k | 96x96 | bb: Lit by HD 191692 (B9.5III, magnitude 3.24).
vdB 130 | | rn | 3k 1k 2k 3m | 1.2x1.2 | ha: The nebula is starlight on dust; the sky round it glows brightly in Hα. | bb: Lit by HD 228789 (B, magnitude 9.50). | o3: The field's faint OIII round it, not its own. | s2: The field's SII glows round it.
vdB 131 | | rn | 2k 0k 0k 3k | 5.6x5.6 | bb: Lit by BD+41 3731 (B7, magnitude 9.10). | ha: No gas of its own: the Cygnus glow round it shows clearly in Hα.
vdB 132 | | rn | 2k 0k 0k 3k | 5.6x5.6 | bb: Lit by BD+41 3737 (B6, magnitude 8.70). | ha: The nebula is starlight on dust; the sky round it glows brightly in Hα.
vdB 133 | | rn | 1k 0k 0k 3k | 11.4x11.4 | bb: Lit by HD 195593 (F5Iab, magnitude 6.19). | ha: Only the faint Cygnus glow round it: the nebula itself is reflection.
vdB 134 | | rn | 2k 0k 1m 1m | 22x22 | bb: Lit by HD 195556 (B2V, magnitude 4.95).
vdB 135 | | rn | 0k 0k 0k 1m | 2.8x2.8 | bb: Lit by BD+31 4152.
vdB 136 | | rn | 2k 0k 1m 1m | 8.6x8.6 | bb: Lit by HD 196819 (K3II, magnitude 7.80).
vdB 137 | | rn | 1k 0k 0k 3k | 13.6x13.6 | bb: Lit by HD 199478 (B8Ia, magnitude 5.69).
vdB 138 | | rn | 1k 0k 0k 1k | 7.4x7.4 | bb: Lit by HD 199714 (B8Ib, magnitude 8.28).
vdB 139 | | rn | 0k 0k 0k 4k | 17x17 | bb: Lit by HD 200775 (B5e, magnitude 6.80).
vdB 140 | | rn | 1k 0k 1m 2k | 20x20 | bb: Lit by HD 203025 (B2IIIe, magnitude 6.41).
vdB 142 | | rn | 3k 1k 1k 2m | 1.2x1.2 | ha: The nebula is starlight on dust; the sky round it glows brightly in Hα. | bb: Lit by HD 239710 (B3, magnitude 8.80). | o3: The OIII is IC 1396's glow round it, not its own.
vdB 143 | | rn | 1k 0k 0k 3k | 9.6x9.6 | bb: Lit by HD 206135 (A0, magnitude 8.30).
vdB 144 | | rn | 0k 0k 0k 1m | 3.4x3.4 | bb: Lit by HD 206509 (K0III, magnitude 6.00).
vdB 145 | | rn | 1k 0k 1m 2m | 8.6x8.6 | bb: Lit by HD 206887 (F2, magnitude 7.40).
vdB 146 | | rn | 1k 0k 0k 3k | 9x9 | bb: Lit by BD+65 1637.
vdB 147 | | rn | 1k 0k 0k 2m | 1.8x1.8 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by BD+46 3471.
vdB 148 | | rn | 1k 0k 0k 1m | 3.4x3.4 | bb: Lit by HD 239856 (F2, magnitude 8.70).
vdB 149 | | rn | 0k 0k 0k 2k | 5.2x5.2 | bb: Lit by BD+72 1018.
vdB 150 | | rn | 0k 0k 0k 2k | 11.4x11.4 | bb: Lit by HD 210806 (A0, magnitude 8.40).
vdB 151 | | rn | 1k 0k 0k 1m | 10.8x10.8 | bb: Lit by HD 211073 (K3III, magnitude 4.49).
vdB 153 | | rn | 1k 0k 1m 2m | 2.8x2.8 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα. | bb: Lit by BD+61 2292.
vdB 154 | | rn | 1k 0k 0m 1k | 10.2x10.2 | bb: Lit by BD+64 1677. | ha: The glow round it is the field's, rising towards Sh2-150 to the south.
vdB 155 | | rn | 2k 0k 1m 2m | 6.2x6.2 | bb: Lit by HD 216629 (B2pe, magnitude 9.29).
vdB 156 | | rn | 0k 0k 0k 1m | 188x188 | bb: Lit by HD 217675 (B6p, magnitude 3.62).
vdB 157 | | rn | 0k 0k 0k 1m | 4.6x4.6 | bb: Lit by HD 217903 (A0, magnitude 7.80).
vdB 158 | | rn | 0k 0k 0k 2k | 3.4x3.4 | bb: Lit by HD 222142 (B9, magnitude 9.00).
# ---- Barnard's dark clouds (first pass, 11 Dec 2026): RGB from the Lynds opacity
# class of the matching LDN cloud ("known" where the SFD dust map agrees), Hα of
# the sky behind them from Finkbeiner. Sizes from the planner's own catalogue. ----
B3 | | dark | 1k 0k 0k 2k | 20x20 | ha: The Milky Way behind and round it glows faintly in Hα.
B4 |  | dark | 1k 0k 0k 2k | 45x45 | ha: The Milky Way behind and round it glows faintly in Hα.
B5 | LDN 1471 | dark | 1k 0k 0k 2k | 60x60 | ha: The Milky Way behind and round it glows faintly in Hα.
B6 | LDN 1387 | dark | 0k 0k 0k 2m | 11x8
B8 | LDN 1394 | dark | 0k 0k 0k 2m | 29x29
B12 | LDN 1407 | dark | 0k 0k 0k 2m | 24.4x24.4
B14 | LDN 1532 | dark | 0k 0k 0k 2k | 3x3
B15 | LDN 1445 | dark | 0k 0k 0k 2m | 19.6x19.6
B16 | LDN 1445 | dark | 0k 0k 0k 2m | 19.6x19.6
B17 | LDN 1445 | dark | 0k 0k 0k 2m | 19.6x19.6
B18 | LDN 1529|Kutner's Cloud|LDN 1531 | dark | 0k 0k 0k 2k | 32x32
B19 | LDN 1521 | dark | 0k 0k 0k 2m | 60x60
B21 | LDN 1406 | dark | 0k 0k 0k 2m | 10x10
B23 | LDN 1503 | dark | 0k 0k 0k 2m | 6.1x6.1
B24 | LDN 1507 | dark | 0k 0k 0k 2m | 20.3x20.3
B25 | LDN 1465 | dark | 0k 0k 0k 2m | 8x8
B26 | LDN 1517 | dark | 0k 0k 0k 3k | 5x5
B27 | LDN 1517 | dark | 0k 0k 0k 3k | 15.3x15.3
B28 | LDN 1519 | dark | 0k 0k 0k 2k | 4x4
B29 | LDN 1523 | dark | 0k 0k 0k 3k | 10x10
B30 | LDN 1577 | dark | 1k 0k 0t 2k | 67x67 | ha: The Milky Way behind and round it glows faintly in Hα.
B31 | LDN 1582 | dark | 2k 0k 1m 2m | 30x30 | ha: The Milky Way behind and round it glows clearly in Hα.
B32 | LDN 1582 | dark | 3k 0k 0t 2m | 7.1x7.1 | ha: No gas of its own: the Lambda Orionis ring's rim glows round it in Hα.
B35 | LDN 1596 | dark | 2k 0k 0k 2k | 15x15 | ha: The Milky Way behind and round it glows clearly in Hα.
B36 | LDN 1599 | dark | 1k 0k 0m 2k | 120x120 | ha: The Milky Way behind and round it glows faintly in Hα.
B37 | LDN 1605 | dark | 1k 0k 1m 2m | 175x175 | ha: The Milky Way behind and round it glows faintly in Hα.
B38 |  | dark | 1k 0k 0k 2m | 60x60 | ha: The Milky Way behind and round it glows faintly in Hα.
B39 | LDN 1610 | dark | 3k 0t 0k 2m | 9.3x9.3 | ha: The Milky Way behind and round it glows brightly in Hα.
B42 |  | dark | 1k 0k 0e 4k | 90x90 | ha: The Milky Way behind and round it glows faintly in Hα. | bb: The Rho Ophiuchi nebula (IC 4604): blue reflection and dark dust.
B44a | | dark | 2m 0t 0t 3m | 5x5 | ha: The Milky Way behind and round it glows clearly in Hα.
B45 | LDN 1744|LDN 1765 | dark | 0m 0k 0k 2k | 120x120
B46 | LDN 1775|LDN 1777 | dark | 0m 0k 0k 2k | 6.1x6.1
B47 | LDN 1792|LDN 1791 | dark | 0m 0k 0k 2k | 8.8x8.8
B48 | | dark | 2m 0t 0t 3m | 40x40 | ha: The Milky Way behind and round it glows clearly in Hα.
B49 | LDN 1679 | dark | 2m 0t 0t 3k | 7x4 | ha: The Milky Way behind and round it glows clearly in Hα.
B50 | | dark | 1m 0k 0k 3m | 15x15 | ha: The Milky Way behind and round it glows faintly in Hα.
B51 | LDN 15 | dark | 0m 0k 0k 3k | 20x20
B53 | | dark | 1m 0k 0k 2m | 60x60 | ha: The Milky Way behind and round it glows faintly in Hα.
B54 | | dark | 1m 0k 0k 3m | 5x5 | ha: The Milky Way behind and round it glows faintly in Hα.
B55 | LDN 1682 | dark | 1m 0k 0k 2k | 16x16 | ha: The Milky Way behind and round it glows faintly in Hα.
B56 | LDN 1685 | dark | 2m 0t 0t 2k | 3x3 | ha: The Milky Way behind and round it glows clearly in Hα.
B57 | LDN 11 | dark | 0m 0k 0k 3k | 5x5
B58 | | dark | 1m 0k 0k 3m | 30x30 | ha: The Milky Way behind and round it glows faintly in Hα.
B60 | LDN 39 | dark | 0m 0k 0k 2k | 13x13
B61 | LDN 111 | dark | 0m 0k 0k 3k | 11x3
B62 | LDN 100 | dark | 0m 0k 0k 3k | 18.5x18.5
B63 | LDN 79 | dark | 0m 0k 0k 2k | 60x60
B64 | LDN 173 | dark | 0m 0k 0k 3k | 9.6x9.6
B67a | LDN 102 | dark | 0m 0k 0k 3k | 12.7x12.7
B69 | LDN 55|LDN 53 | dark | 0m 0k 0k 3k | 3x1
B70 | LDN 54 | dark | 0m 0k 0k 2m | 4x4
B71 | LDN 53 | dark | 0m 0k 0k 3k | 1x1
B76 | LDN 50 | dark | 0m 0k 0k 2k | 8x5
B77 | LDN 69 | dark | 0m 0k 0k 2m | 60x60
B79 | LDN 216 | dark | 0m 0k 0k 3k | 30x30
B81 | LDN 113 | dark | 0m 0k 0k 1m | 1x1
B82 | LDN 113 | dark | 0m 0k 0k 1m | 2x1.5
B83 | LDN 109 | dark | 0m 0k 0k 2m | 7x7
B83a | LDN 233 | dark | 1m 0k 0k 3m | 4x4 | ha: The Milky Way behind and round it glows faintly in Hα.
B84 | LDN 235 | dark | 0m 0k 0k 3m | 13.2x13.2
B84a | LDN 302 | dark | 1m 0k 0k 2m | 13.5x13.5 | ha: The Milky Way behind and round it glows faintly in Hα.
B85 |  | dark | 3m 0t 0t 2t | 7x5 | ha: The Trifid Nebula's own Hα glows brightly behind and round these dark lanes.
B87 | LDN 1771 | dark | 1m 0k 0k 2k | 28x12 | ha: The Milky Way behind and round it glows faintly in Hα.
B88 |  | dark | 3m 0t 0t 2t | 2x2 | ha: A small dark globule on the Lagoon Nebula, whose own Hα glows brightly round it.
B89 |  | dark | 3m 0t 0t 2t | 0.5x0.5 | ha: A small dark globule on the Lagoon Nebula, whose own Hα glows brightly round it.
B90 | LDN 108 | dark | 0m 0k 0k 3m | 3x3
B91 | LDN 227 | dark | 3m 0t 0t 2m | 5x5 | ha: The Milky Way behind and round it glows brightly in Hα.
B93 | LDN 327 | dark | 3m 0t 0t 2m | 2x2 | ha: The Milky Way behind and round it glows brightly in Hα.
B94 | LDN 416 | dark | 1k 0k 0k 3m | 15x15 | ha: The Milky Way behind and round it glows faintly in Hα.
B95 | LDN 406 | dark | 1k 0k 0k 2m | 58.5x58.5 | ha: The Milky Way behind and round it glows faintly in Hα.
B96 | LDN 420 | dark | 1k 0k 0k 2m | 6.8x6.8 | ha: The Milky Way behind and round it glows faintly in Hα.
B97 | LDN 423 | dark | 0k 0k 0k 2m | 60x60
B98 | LDN 239 | dark | 0m 0k 0k 3k | 9.1x9.1
B99 | LDN 313 | dark | 1m 0k 0k 2k | 7x7 | ha: The Milky Way behind and round it glows faintly in Hα.
B100 | LDN 443 | dark | 0k 0k 0k 2m | 14.4x14.4
B102 | LDN 401 | dark | 1k 0k 0k 2m | 5x5 | ha: The Milky Way behind and round it glows faintly in Hα.
B103 | LDN 497 | dark | 0k 0k 0k 3m | 11.1x11.1
B105 | LDN 506 | dark | 1k 0k 0k 2m | 0.5x0.5 | ha: The Milky Way behind and round it glows faintly in Hα.
B108 | | dark | 1k 0k 0k 2t | 3x3 | ha: The Milky Way behind and round it glows faintly in Hα.
B109 |  | dark | 1k 0k 0t 2t | 0.7x0.7 | ha: The Milky Way behind and round it glows faintly in Hα.
B110 | LDN 530 | dark | 0k 0k 0k 3m | 23.8x23.8
B111 | LDN 530 | dark | 1k 0k 0k 3m | 120x120 | ha: The Milky Way behind and round it glows faintly in Hα.
B112 | LDN 516 | dark | 1k 0k 0k 2m | 18x18 | ha: The Milky Way behind and round it glows faintly in Hα.
B114 | LDN 514 | dark | 0k 0k 0k 2m | 6x6
B115 | LDN 518 | dark | 1k 0k 0k 2m | 6x6 | ha: The Milky Way behind and round it glows faintly in Hα.
B116 | LDN 512 | dark | 0k 0k 0k 2m | 15x15
B117 | LDN 509 | dark | 0k 0k 0k 3m | 1x1
B118 | LDN 509 | dark | 0k 0k 0k 3m | 2x2
B122 | LDN 545 | dark | 0k 0k 0k 2m | 4x4
B123 | LDN 546 | dark | 0k 0k 0k 2m | 1.5x1.5
B124 | LDN 551 | dark | 0k 0k 0k 2m | 3x3
B125 | LDN 551 | dark | 0k 0k 0k 2m | 9x9
B126 | LDN 556 | dark | 0k 0k 0k 2m | 8x8
B127 | LDN 544 | dark | 0k 0k 0k 2m | 4.5x4.5
B129 | LDN 549 | dark | 0k 0k 0k 2m | 5x5
B130 | LDN 542 | dark | 0k 0k 0k 2m | 7x7
B132 | LDN 567 | dark | 0k 0k 0k 3m | 10.5x10.5
B133 | LDN 531 | dark | 0k 0k 0k 3k | 11x5
B134 | LDN 543 | dark | 0k 0k 0k 3k | 6x6
B135 | LDN 581 | dark | 0k 0k 0k 3k | 18.2x18.2
B136 | LDN 580 | dark | 0k 0k 0k 2k | 8x8
B137 | LDN 618 | dark | 0k 0k 0k 2k | 8x8
B138 | LDN 627 | dark | 0k 0k 0k 1m | 180x180
B139 | LDN 619 | dark | 0k 0k 0k 2k | 8.6x8.6
B140 | LDN 642 | dark | 0k 0k 0k 2m | 60x60
B144 | LDN 847 | dark | 2k 1m 1m 2m | 270x270 | ha: The Milky Way behind and round it glows clearly in Hα. | o3: Faint OIII and SII here are the Cygnus field's glow, not the cloud's.
B145 | LDN 865 | dark | 2k 1m 2m 2m | 45x45 | ha: The Milky Way behind and round it glows clearly in Hα. | o3: The OIII and SII round it are the Cygnus field's glow, not the cloud's.
B146 |  | dark | 2k 0k 0k 3m | 2x2 | ha: The Milky Way behind and round it glows clearly in Hα.
B147 | LDN 853 | dark | 2k 1m 2m 2m | 11x11 | ha: The Milky Way behind and round it glows clearly in Hα. | o3: The OIII and SII round it are the Cygnus field's glow, not the cloud's.
B151 | LDN 1063 | dark | 0k 0k 0k 2m | 60x60
B152 | LDN 1125 | dark | 1k 0k 0k 2m | 6.8x6.8 | ha: The Milky Way behind and round it glows faintly in Hα.
B153 | LDN 1080 | dark | 0k 0k 0k 2m | 60x60
B154 | LDN 1080 | dark | 0k 0k 0k 2m | 8x8
B155 | LDN 983 | dark | 0k 0k 0k 2m | 13x13
B156 | | dark | 1k 0k 0k 2t | 8x8 | ha: The Milky Way behind and round it glows faintly in Hα.
B157 | LDN 1075|LDN 1079 | dark | 0k 0k 0k 2m | 5x5
B159 | LDN 973|LDN 977 | dark | 0k 0k 0k 2k | 25x25
B160 | LDN 1088 | dark | 2k 0k 0k 2m | 31x31 | ha: The Milky Way behind and round it glows clearly in Hα.
B161 | LDN 1110 | dark | 3k 0t 0k 2m | 3x3 | ha: The Milky Way behind and round it glows brightly in Hα. | o3: The IC 1396 glow round it shows a little OIII; the globule has none.
B162 | | dark | 2k 0k 0k 2m | 13x13 | ha: The Milky Way behind and round it glows clearly in Hα.
B163 | LDN 1106|LDN 1104 | dark | 2k 0t 0t 2m | 5x2.5 | ha: The Milky Way behind and round it glows clearly in Hα.
B164 | LDN 1070 | dark | 0k 0k 0k 2m | 15.1x15.1
B165 | | dark | 1k 0k 0k 2m | 18x18 | ha: The Milky Way behind and round it glows faintly in Hα.
B166 | LDN 1144 | dark | 1k 0k 0k 2m | 11.1x11.1 | ha: The Milky Way behind and round it glows faintly in Hα.
B167 | | dark | 1k 0k 0k 2m | 5x5 | ha: The Milky Way behind and round it glows faintly in Hα.
B168 | LDN 1055 | dark | 1k 0k 0k 2m | 10x10 | ha: The Milky Way behind and round it glows faintly in Hα. | tip: The dark lane runs about 1.5° west from the Cocoon Nebula (IC 5146).
B169 | LDN 1143 | dark | 1k 0k 0k 3m | 60x60 | ha: The Milky Way behind and round it glows faintly in Hα.
B170 | LDN 1149|LDN 1143 | dark | 1k 0k 0k 3m | 9.6x9.6 | ha: The Milky Way behind and round it glows faintly in Hα.
B171 | LDN 1153 | dark | 1k 0k 0k 2m | 19x19 | ha: The Milky Way behind and round it glows faintly in Hα.
B173 | LDN 1169 | dark | 2k 0k 0k 2m | 4x4 | ha: The Milky Way behind and round it glows clearly in Hα.
B174 | LDN 1164|LDN 1165 | dark | 1k 0k 0k 3k | 19x19 | ha: The Milky Way behind and round it glows faintly in Hα.
B202 | LDN 1451 | dark | 0k 0k 0k 2k | 22x22
B203 | LDN 1448 | dark | 0k 0k 0k 2k | 30x20
B204 | LDN 1455 | dark | 0k 0k 0k 2k | 14x14
B207 | LDN 1491 | dark | 0k 0k 0k 2k | 8x4
B210 | LDN 1501 | dark | 0k 0k 0k 1m | 66x66
B219 | LDN 1500 | dark | 0k 0k 0k 2k | 120x120
B223 |  | dark | 2k 0k 1m 2m | 8x8 | ha: Its east edge, facing Lambda Orionis, glows in Hα and SII.
B224 | | dark | 1k 0k 0k 3m | 20x20 | ha: The Milky Way behind and round it glows faintly in Hα.
B225 |  | dark | 2k 0k 1m 3m | 15x15 | ha: The Lambda Orionis ring glows brightly in Hα and SII behind and round it.
B230 | LDN 1781 | dark | 0k 0k 0k 2k | 60x60
B232 | | dark | 2m 0t 0t 2m | 10x10 | ha: The Milky Way behind and round it glows clearly in Hα.
B234 | | dark | 1m 0k 0k 3m | 18x18 | ha: The Milky Way behind and round it glows faintly in Hα.
B235 | | dark | 2m 0t 0t 3m | 7x7 | ha: The Milky Way behind and round it glows clearly in Hα.
B236 |  | dark | 1m 0k 0k 3m | 10x10 | ha: The Milky Way behind and round it glows faintly in Hα.
B237 | | dark | 1m 0k 0k 3m | 37x37 | ha: The Milky Way behind and round it glows faintly in Hα.
B238 | LDN 1759 | dark | 0m 0k 0k 3k | 11.1x11.1
B239 | | dark | 1m 0k 0k 3m | 15x15 | ha: The Milky Way behind and round it glows faintly in Hα.
B240 | | dark | 1m 0k 0k 2m | 20x20 | ha: The Milky Way behind and round it glows faintly in Hα.
B241 | | dark | 1m 0k 0k 3m | 12x12 | ha: The Milky Way behind and round it glows faintly in Hα.
B242 | | dark | 1m 0k 0k 3m | 19x19 | ha: The Milky Way behind and round it glows faintly in Hα.
B243 | LDN 1716 | dark | 0m 0k 0k 2k | 25x25
B244 | LDN 1736|LDN 1737 | dark | 0m 0k 0k 2k | 25x25
B245 | LDN 1726 | dark | 1m 0k 0k 2k | 8x8 | ha: The Milky Way behind and round it glows faintly in Hα.
B247 | | dark | 1m 0k 0k 3m | 4x4 | ha: The Milky Way behind and round it glows faintly in Hα.
B248 | LDN 1733 | dark | 1m 0k 0k 2k | 10x10 | ha: The Milky Way behind and round it glows faintly in Hα.
B249 | LDN 1727 | dark | 1m 0k 0k 3m | 13x13 | ha: The Milky Way behind and round it glows faintly in Hα.
B250 | LDN 1742 | dark | 1m 0k 0k 2k | 15x15 | ha: The Milky Way behind and round it glows faintly in Hα.
B252 | LDN 1698|LDN 1699 | dark | 2m 0t 0t 2m | 13.2x13.2 | ha: The Milky Way behind and round it glows clearly in Hα.
B253 | LDN 56 | dark | 0m 0k 0k 2k | 60x60
B254 | | dark | 1m 0k 0k 2m | 40x40 | ha: The Milky Way behind and round it glows faintly in Hα.
B255 | LDN 59 | dark | 0m 0k 0k 2k | 5x5
B256 | LDN 1749 | dark | 0m 0k 0k 2k | 50x50
B257 | | dark | 1m 0k 0k 2m | 15x15 | ha: The Milky Way behind and round it glows faintly in Hα.
B258 | | dark | 1m 0k 0k 2m | 40x40 | ha: The Milky Way behind and round it glows faintly in Hα. | tip: Its dense cores are darker than the rest of the cloud.
B259 | LDN 177 | dark | 0m 0k 0k 2k | 30x30
B260 | LDN 14 | dark | 0m 0k 0k 2m | 10x10
B261 | LDN 85|LDN 81 | dark | 0m 0k 0k 2m | 6.4x6.4
B263 | | dark | 1m 0k 0k 3m | 30x30 | ha: The Milky Way behind and round it glows faintly in Hα.
B267 | LDN 36 | dark | 0m 0k 0k 2m | 4x4
B268 | LDN 178 | dark | 0m 0k 0k 2m | 75x75
B271 | | dark | 1m 0k 0k 2t | 120x120 | ha: The Milky Way behind and round it glows faintly in Hα.
B273 | | dark | 1m 0k 0k 2t | 15x15 | ha: The Milky Way behind and round it glows faintly in Hα.
B275 | | dark | 1m 0k 0k 2t | 13x13 | ha: The Milky Way behind and round it glows faintly in Hα.
B276 | LDN 219 | dark | 0m 0k 0k 3k | 19.6x19.6
B277 | LDN 144 | dark | 0m 0k 0k 2m | 18x18
B278 | | dark | 1m 0k 0k 2m | 15x15 | ha: The Milky Way behind and round it glows faintly in Hα.
B280 | LDN 207 | dark | 0m 0k 0k 2m | 60x60
B281 |  | dark | 1m 0k 0k 1t | 45x25 | ha: The Milky Way behind and round it glows faintly in Hα.
B282 | | dark | 1m 0k 0k 2t | 18x18 | ha: The Milky Way behind and round it glows faintly in Hα.
B283 | | dark | 1m 0k 0k 3m | 75x75 | ha: The Milky Way behind and round it glows faintly in Hα.
B284 | LDN 330|LDN 326 | dark | 0k 0k 0k 2k | 25x25
B286 | | dark | 1m 0k 0k 2m | 15x15 | ha: The Milky Way behind and round it glows faintly in Hα.
B287 |  | dark | 1m 0k 0k 2m | 30x30 | ha: The Milky Way behind and round it glows faintly in Hα.
B288 |  | dark | 1m 0k 0k 2k | 2x2 | ha: The Milky Way behind and round it glows faintly in Hα.
B289 | LDN 35 | dark | 0m 0k 0k 2m | 25x25
B290 | | dark | 2m 0t 0t 2k | 3x3 | ha: The Milky Way behind and round it glows clearly in Hα.
B291 | | dark | 1m 0k 0k 3m | 5x5 | ha: The Milky Way behind and round it glows faintly in Hα.
B292 | LDN 1760 | dark | 1m 0k 0k 2k | 60x60 | ha: The Milky Way behind and round it glows faintly in Hα.
B293 | | dark | 1m 0k 0k 3m | 18x18 | ha: The Milky Way behind and round it glows faintly in Hα.
B294 | | dark | 1m 0k 0k 2t | 3x3 | ha: The Milky Way behind and round it glows faintly in Hα.
B295 | LDN 3 | dark | 0m 0k 0k 1m | 50x50
B296 |  | dark | 3m 0t 0t 2t | 4x4 | ha: A small dark globule on the Lagoon Nebula, whose own Hα glows brightly round it.
B297 | LDN 307 | dark | 1m 0k 0k 3m | 75x75 | ha: The Milky Way behind and round it glows faintly in Hα.
B298 | LDN 41 | dark | 0m 0k 0k 2m | 4x4
B299 | LDN 120 | dark | 1m 0k 0k 2m | 8x5 | ha: The Milky Way behind and round it glows faintly in Hα.
B300 |  | dark | 1m 0k 0k 2k | 28x16 | ha: The Milky Way behind and round it glows faintly in Hα.
B301 | | dark | 1m 0k 0k 2t | 30x30 | ha: The Milky Way behind and round it glows faintly in Hα.
B302 | LDN 213|LDN 214 | dark | 3m 0t 0t 2m | 30x30 | ha: The glow round it is NGC 6559's, just to the south-east.
B303 | LDN 210|LDN 213 | dark | 3m 0t 0t 2m | 1x1 | ha: The Milky Way behind and round it glows brightly in Hα.
B304 |  | dark | 2m 0t 0t 2t | 30x30 | ha: The Milky Way behind and round it glows clearly in Hα.
B306 | LDN 195 | dark | 1m 0k 0k 2m | 4x4 | ha: The Milky Way behind and round it glows faintly in Hα.
B307 | LDN 335 | dark | 3m 0t 0t 2m | 6x6 | ha: The Milky Way behind and round it glows brightly in Hα.
B308 | | dark | 1m 0k 0k 2m | 6x6 | ha: The Milky Way behind and round it glows faintly in Hα.
B309 | LDN 252 | dark | 1m 0k 0k 2m | 5x5 | ha: The Milky Way behind and round it glows faintly in Hα.
B310 |  | dark | 1m 0k 0k 2t | 2x2 | ha: The Milky Way behind and round it glows faintly in Hα.
B311 | LDN 356 | dark | 1m 0k 0k 2m | 6x6 | ha: The Milky Way behind and round it glows faintly in Hα.
B312 | LDN 379 | dark | 2k 0k 0k 2k | 75x75 | ha: The Milky Way behind and round it glows clearly in Hα.
B313 | | dark | 2k 0k 0k 2t | 15x15 | ha: The Milky Way behind and round it glows clearly in Hα.
B314 | LDN 445 | dark | 0k 0k 0k 2m | 19.9x19.9
B315 | LDN 344 | dark | 0m 0k 0k 2k | 5x5
B318 | LDN 516 | dark | 1k 0k 0k 2m | 60x60 | ha: The Milky Way behind and round it glows faintly in Hα.
B319 | | dark | 1k 0k 0k 2t | 7x7 | ha: The Milky Way behind and round it glows faintly in Hα.
B320 | LDN 521 | dark | 0k 0k 0k 2m | 15x15
B327 | LDN 552 | dark | 0k 0k 0k 2k | 25x25
B329 | | dark | 1k 0k 0k 2t | 6x6 | ha: The Milky Way behind and round it glows faintly in Hα.
B330 | LDN 647 | dark | 0k 0k 0k 2m | 30x30
B333 | LDN 682 | dark | 0k 0k 0k 2m | 60x60
B334 | LDN 701 | dark | 0k 0k 0k 2k | 3x3
B335 | LDN 663 | dark | 0k 0k 0k 3k | 6x6
B336 | LDN 702 | dark | 0k 0k 0k 2m | 2x2
B337 | LDN 705 | dark | 0k 0k 0k 2m | 3x3
B338 | LDN 668 | dark | 0k 0k 0k 2k | 8x8
B339 | LDN 678 | dark | 0k 0k 0k 2k | 60x60
B340 | LDN 707 | dark | 0k 0k 0k 2k | 10.5x10.5
B341 | | dark | 1k 0k 0k 2t | 30x30 | ha: The Milky Way behind and round it glows faintly in Hα.
B342 | LDN 885 | dark | 3k 1m 2m 2m | 4x4 | ha: The Milky Way behind and round it glows brightly in Hα. | o3: The OIII and SII round it are the Sadr region's glow, not the cloud's.
B343 | LDN 880 | dark | 3k 1m 2m 2m | 13x13 | ha: The Milky Way behind and round it glows brightly in Hα. | o3: The OIII and SII round it are the Sadr region's glow, not the cloud's.
B344 |  | dark | 3k 0k 1m 2t | 7x7 | ha: The Milky Way behind and round it glows brightly in Hα, with some SII.
B345 | | dark | 3k 0k 1m 4m | 15x15 | ha: Cygnus gas glows brightly in Hα on and round it, with some SII.
B346 | | dark | 2k 0k 0k 2t | 10x10 | ha: The Milky Way behind and round it glows clearly in Hα.
B347 |  | dark | 3k 1m 2m 2t | 1x1 | ha: A small globule on IC 1318, whose own Hα and SII glow brightly round it.
B348 | LDN 906 | dark | 1k 0k 0m 2m | 60x60 | ha: The Milky Way behind and round it glows faintly in Hα.
B349 | LDN 931 | dark | 2k 0t 0t 2m | 6x6 | ha: The Milky Way behind and round it glows clearly in Hα.
B350 | | dark | 2k 0k 0k 2t | 3x3 | ha: The Milky Way behind and round it glows clearly in Hα.
B351 | | dark | 1k 0k 0k 2t | 20x20 | ha: The Milky Way behind and round it glows faintly in Hα.
B352 | LDN 941 | dark | 2k 0k 0k 2m | 22x22 | ha: The Milky Way behind and round it glows clearly in Hα.
B353 |  | dark | 3k 1m 1m 2t | 9x9 | ha: Cygnus gas by the North America Nebula glows brightly round it, with some OIII and SII.
B354 | LDN 1071 | dark | 0k 0k 0k 2k | 60x60
B355 |  | dark | 3k 1m 0t 2t | 5x5 | ha: The Milky Way behind and round it glows brightly in Hα. | o3: The North America Nebula's OIII glows faintly round it, not the cloud's own.
B356 | LDN 950 | dark | 1k 0k 0k 2m | 22.7x22.7 | ha: The Milky Way behind and round it glows faintly in Hα.
B357 | LDN 1053 | dark | 0k 0k 0k 2m | 12.3x12.3
B358 | | dark | 2k 0k 1m 2t | 20x20 | ha: The Milky Way behind and round it glows clearly in Hα, with some SII.
B359 | LDN 1068 | dark | 0k 0k 0k 2m | 11.1x11.1
B360 | LDN 1063|LDN 1065 | dark | 0k 0k 0k 2m | 10.3x10.3
B362 | | dark | 1k 0k 0k 2m | 15x15 | ha: The Milky Way behind and round it glows faintly in Hα.
B363 | LDN 1007 | dark | 1k 0k 0k 2m | 40x40 | ha: The Milky Way behind and round it glows faintly in Hα.
B364 | LDN 1079 | dark | 0k 0k 0k 2m | 75x75
B365 | LDN 1090 | dark | 2k 0k 0k 2m | 22x22 | ha: The Milky Way behind and round it glows clearly in Hα.
B366 | LDN 1131 | dark | 1k 0k 0k 2m | 10x10 | ha: The Milky Way behind and round it glows faintly in Hα.
B367 | LDN 1113 | dark | 3k 0k 0k 2m | 5x5 | ha: The Milky Way behind and round it glows brightly in Hα.
B368 | LDN 1137 | dark | 1k 0k 1m 2m | 14x14 | ha: The Milky Way behind and round it glows faintly in Hα.
B369 | LDN 1150 | dark | 2k 0k 0k 2m | 5x5 | ha: The Milky Way behind and round it glows clearly in Hα.
B370 |  | dark | 1k 0k 0k 2t | 30x30 | ha: The Milky Way behind and round it glows faintly in Hα.
# ---- RCW southern Hα regions (first pass, 11 Dec 2026): Hα from the RCW plates'
# brightness, "known" where the narrowband or all-sky Hα survey agrees. OIII and
# SII left to the star lighting them. Types from SIMBAD. ----
RCW 1 | NGC 2327 | hii | 3k 1k 2k 1k | 150x150
RCW 3 | LBN 1032|Sh2-294 | hii | 3k 0m 2m 1k | 4x4
RCW 4 | | hii | 1k 0m 1m 0t | 60x60
RCW 7 | DG 121 | hii | 3k 1e 1e 1k | 17x15 | ha: Same nebula as Sh2-302 (Gum 6).
RCW 8 | LBN 1048|Sh2-305 | hii | 3m 0e 2e 1t | 3x2
RCW 9 | | hii | 1k 0e 0e 0e | 90x30
RCW 10 | | hii | 1k 0e 0e 0e | 18x14
RCW 12 | | hii | 3k 0e 2e 1e | 6x3
RCW 13 | LBN 1053|Sh2-309 | hii | 2k 0e 1e 0e | 12x10
RCW 14 | | hii | 2m 0e 1e 0e | 6x4
RCW 15 | | hii | 1k 0e 0e 0e | 300x300
RCW 17 | NGC 2452 | pn | 3k 4e 2e 1k | 0.3x0.3 | o3: Brighter than Hα: a high-excitation nebula with a very hot star.
RCW 18 | | hii | 3m -u -u 1e | 1x1
RCW 19 | | hii | 3k 1k 2e 1k | 48x40
RCW 20 | NGC 2579 | hii | 4k 3e 1e 1t | 3.3x3.3 | o3: As bright as Hα in the gas, but thick dust cuts it to about 0.4 of Hα as seen.
RCW 21 | | pn | 2k 2e 1e 1e | 1x1 | tip: NII is four times Hα here: a wide Hα filter takes both.
RCW 22 | | hii | 2k 1e 1e 0e | 45x45
RCW 23 | | hii | 3m -u -u 1e | 2x1
RCW 24 | | pn | 1k 1t 0e 0e | 16.8x6.7
RCW 25 | | hii | 3m -u -u 1e | 2x1
RCW 26 | | hii | 2m -u -u 0e | 3x3
RCW 27 | | hii | 4k 2e 2e 1e | 100x100
RCW 28 | | hii | 3m -u -u 1e | 2x1
RCW 29 | | hii | 3m -u -u 1e | 2x2
RCW 30 | | hii | 3m -u -u 1e | 2x2
RCW 31 | | hii | 3m -u -u 1e | 3x2
RCW 32 | | hii | 4k 1k 2k 1t | 27x27 | tip: Mostly Hα: OIII is very faint here, so Hα with RGB stars works well.
RCW 33 | | hii | 4m 2e 2e 1e | 95x80
RCW 34 | | hii | 3m 1k 1k 1t | 2x2
RCW 35 | | hii | 4m 2e 2e 1e | 30x30
RCW 36 | | hii | 2k 0e 1e 0e | 12x6
RCW 38 | | hii | 4k 3k 2k 1t | 40x40
RCW 39 | | hii | 3m 1e 1e 1t | 2x2
RCW 40 | | hii | 4k 1k 1k 1t | 8x8
RCW 41 | | hii | 2m 0e 1e 0e | 8x4
RCW 42 | | hii | 3m 2e 2e 1e | 9x7
RCW 43 | NGC 2899 | pn | 2k 2k 2e 1m | 2x2 | s2: Unusually strong for a planetary, like its NII. | tip: NII is four times Hα here: a wide Hα filter takes both.
RCW 44 | | pn | 2k 2e 1e 0e | 2x2
RCW 45 | | hii | 1k 0e 0e 0e | 16x16
RCW 46 | | hii | 3m 1e 2e 1e | 15x15
RCW 47 | | hii | 2k 0e 1e 0e | 25x20
RCW 48 | NGC 3199 | wr | 3k 3k 2k 1e | 20x15 | o3: As bright as Hα on the leading edge, lit by the hot Wolf-Rayet star WR 18. | tip: HOO works well.
RCW 50 | | hii | 2k 0e 1e 0e | 12x12
RCW 51 | | hii | 3k 0e 2e 1k | 12x12
RCW 52 | | hii | 3k 1e 2e 1t | 15x15
RCW 54 | | hii | 4m 2e 2e 1e | 210x60
RCW 55 | | hii | 2k 0e 1e 0t | 8x8
RCW 56 | | hii | 2m -u -u 0e | 2x1
RCW 59 | | hii | 2k 0e 1e 0e | 180x150
RCW 60 | IC 2872 | hii | 3k 2e 2e 1k | 15.1x6
RCW 61 | | hii | 3k 1k 2k 1t | 15x15 | o3: Very little: hard to find even after many hours.
RCW 63 | | hii | 1k -u -u 0e | 250x40
RCW 64 | | hii | 3m -u -u 1e | 3x2
RCW 65 | | hii | 2k -u -u 0e | 11x6
RCW 66 | | hii | 2m -u -u 0e | 2x1
RCW 67 | | hii | 2m -u -u 0e | 4x4
RCW 68 | | hii | 3m 0e 2e 1e | 15x15
RCW 69 | | pn | 2m 2t 2e 0e | 5x3 | tip: NII is about seven times Hα here: a wide Hα filter takes both.
RCW 70 | | pn | 2k 2e 1e 1e | 1x1 | tip: NII is about five times Hα here: a wide Hα filter takes both.
RCW 71 | | hii | 3k 0k 1k 1t | 4x3
RCW 72 | | hii | 1m -u -u 0e | 2x2
RCW 73 | | hii | 2m -u -u 0e | 2x2
RCW 74 | | hii | 3m 0e 2e 1e | 15x12
RCW 75 | | hii | 4m 1e 2e 1k | 18x13
RCW 78 | | hii | 4m 2e 2e 1t | 45x30
RCW 79 | | hii | 3k 2e 2e 1e | 9x5
RCW 80 | | hii | 2k 1e 1e 0t | 21x10 | ha: An HII region lit by HR 5171B, often mistaken for the remnant G309.2-0.6.
RCW 81 | | hii | 2m -u -u 0e | 1x1
RCW 82 | | hii | 3m 0e 2e 1e | 5x4
RCW 83 | | hii | 3m 1e 2e 1e | 60x50
RCW 84 | | hii | 2m 0e 1e 0e | 1x1
RCW 85 | | hii | 3m -u -u 1e | 25x20
RCW 87 | | hii | 3k 1e 2e 1e | 2x2
RCW 88 | | hii | 3k -u -u 1e | 3x2
RCW 89 | | snr | 1m 0k 1k 0e | 4x4
RCW 90 | | pn | 3k 1e 0e 1e | 0.08x0.08
RCW 91 | | hii | 3m 2e 2e 1e | 11x10
RCW 92 | | hii | 2m -u -u 0t | 8x5
RCW 93 | | pn | 3k 2k 1k 1e | 0.43x0.43
RCW 94 | | hii | 3k 0e 1e 1t | 20x20 | o3: Next to none: cool stars and heavy dust in front.
RCW 95 | | hii | 3m -u -u 1t | 3x2
RCW 96 | | hii | 1m 0e 0e 0t | 2x2
RCW 97 | | hii | 2m -u -u 0t | 6x5
RCW 98 | | hii | 3k 1e 1e 1t | 6x5
RCW 99 | | hii | 3k 1k 1e 1t | 4x2
RCW 100 | Fine Ring Nebula | pn | 2k 2k 0e 0e | 1x1
RCW 101 | Ant Nebula | pn | 3k 1k 1e 1e | 2x2 | o3: Weak: the Ant glows mostly in Hα and NII. | tip: NII is as strong as Hα: a wide Hα filter takes both.
RCW 102 | | hii | 3k 2e 1e 1t | 12x8
RCW 103 | | snr | 3m 2k 3k 1e | 5x3 | s2: A young remnant: SII is as bright as Hα in the shocked filaments.
RCW 104 | | wr | 2k 0k 1e 0e | 20x20 | o3: Weak; a faint break-out on the south-west side shows in long OIII runs.
RCW 105 | | hii | 3k 2e 1e 1t | 45x35
RCW 106 | | hii | 2k 0e 1e 0t | 35x20
RCW 108 | | hii | 4m 3k 3e 1t | 210x120
RCW 109 | | hii | 3m -u -u 1t | 2x2
RCW 110 | | hii | 3k 1e 2e 1t | 7x3
RCW 111 | | hii | 3k 1e 2e 1t | 5x3
RCW 112 | NGC 6153 | pn | 3k 3k 0k 1k | 0.5x0.5 | o3: As bright as Hα, though dimmed by dust in front. | s2: Almost none.
RCW 113 | | hii | 2k 1e 1e 0t | 360x300
RCW 114 | | snr | 1k 1e 1e 0e | 330x330 | ha: Huge, faint filaments: a camera lens or a wide mosaic, with many hours.
RCW 115 | | hii | 2m -u -u 0t | 4x2
RCW 117 | | hii | 3k 0e 1e 1t | 2x2
RCW 118 | | hii | 2k -u -u 0t | 2x2
RCW 119 | | hii | 4m 2e 2e 1t | 180x145
RCW 120 | Sh2-3 | hii | 3k 1k 1e 1k | 6x6 | tip: Mostly Hα: OIII and SII are very weak, so Hα with RGB stars works well.
RCW 121 | Sh2-4 | hii | 2m 0e 0e 0t | 3x2
RCW 122 | | hii | 2k 0e 0e 0t | 2x2
RCW 123 | | hii | 4m 2e 2e 1t | 75x75
RCW 125 | | hii | 1m 0e 0e 0t | 8x8
RCW 126 | | hii | 2k -u -u 0t | 16x4
RCW 128 | | hii | 3m 1e 1e 1t | 10x10
RCW 129 | | hii | 4m 0e 2e 1t | 180x180
RCW 130 | | hii | 2k 1e 1e 0t | 30x30
RCW 132 | Sh2-12 | hii | 4k 2e 2e 1t | 110x80
RCW 133 | | hii | 4m 2e 2e 1t | 45x40
RCW 134 | | hii | 4m 2e 2e 1t | 60x50
RCW 135 | | pn | 3k 0e 0e 1e | 0.07x0.07 | o3: Almost none: a low-excitation nebula round a cool star.
RCW 136 | | hii | 2m -u -u 0t | 1x1
RCW 137 | | hii | 3k 1e 1e 1t | 18x18
RCW 138 | | hii | 2k -u -u 0t | 8x4
RCW 139 | | hii | 2m 0e 1e 0t | 2x2
RCW 140 | | hii | 3m 0e 1e 1t | 12x12
RCW 141 | LBN 3|Sh2-20 | hii | 1m 0e 0e 0t | 6x4
RCW 142 | | hii | 3m -u 1e 1t | 2x2
RCW 143 | | hii | 2m 0e 1e 0t | 7x6
RCW 144 | | hii | 4m 2e 2e 1t | 85x65
RCW 145 | | hii | 3m 1e 1e 1t | 90x35
RCW 148 | | hii | 3m -u 1e 1t | 2x2
RCW 149 | | hii | 4m 0e 2e 1t | 120x30
RCW 150 | | hii | 3m -u 1e 1t | 2x2
RCW 151 | | hii | 4k 2e 2e 1t | 100x35
RCW 152 | | hii | 2m 0e 1e 0t | 2x2
RCW 153 | | hii | 3k 0e 1e 1t | 60x20
RCW 154 | | hii | 1k 0m 0m 0t | 40x30
RCW 155 | | hii | 2k 0e 1e 0t | 10x10
RCW 156 | | hii | 3k 0e 1e 1t | 50x50
RCW 157 | | hii | 3k 1m 2m 1t | 60x60
RCW 158 | | hii | 2k 0k 1m 0t | 23x23
RCW 159 | | hii | 2k 0m 1m 0t | 15x15
RCW 161 | | hii | 2k 0m 1m 0t | 80x40
RCW 162 | | hii | 3k 1k 2k 1t | 22x10
RCW 163 | | hii | 2k 0m 1m 0t | 10x9
RCW 164 | | hii | 3k 1m 1m 1t | 8x6 | o3: Some in the bright knot just west of the catalogue position.
RCW 166 | | hii | 1k 0k 0k 0t | 15x15
RCW 167 | | hii | 2k 0k 0k 0t | 180x90
RCW 168 | | hii | 3m -u 1e 1t | 1x1
RCW 169 | | hii | 2k 0m 1m 0t | 7x7
RCW 170 | | hii | 1k 0m 0m 0t | 7x5
RCW 171 | | hii | 2k 0m 1m 0t | 5x5
RCW 172 | | hii | 1k 0k 0m 0t | 7x7
RCW 173 | LBN 82|Sh2-60 | hii | 2k 1k 1k 0t | 17x17
RCW 174 | LBN 90|Sh2-64 | hii | 1k 0k 0k 0t | 5x4 | ha: W40: almost hidden behind dust in visible light.
RCW 175 | | hii | 2k 0k 1m 0t | 7x5
RCW 176 | | hii | 2k 0k 1m 0t | 8x8
RCW 177 | | hii | 2k 0m 1m 0t | 12x12
RCW 178 | | hii | 2m 0e 1e 0t | 2x2
RCW 179 | | hii | 1k 0m 1m 0t | 20x15
RCW 180 | | hii | 3m -u 1e 1t | 1x1
RCW 181 | | pn | 1k 0m 0m 0e | 5x5
RCW 182 | LBN 109|Sh2-74 | hii | 2k 0m 1m 0t | 3x3

# ---- Common names (11 Dec 2026): every deep-sky object widely known by a
# nickname, as the gold standard. Views of two or more objects take the
# brighter part's level for each gas; their size is the frame imagers use.
# Galaxies: Hα from 11HUGS or HRS where measured, RGB from NGC 2000.0 and
# SIMBAD magnitudes. Planetaries: Hα from Frew et al. 2013 (small bright ones
# capped at 3, as above). Dark clouds: Lynds' opacity where it reaches;
# Finkbeiner for the Hα round anything in the Milky Way.
Heart and Soul | Heart and Soul Nebulae|IC 1805 and IC 1848 | hii | 4k 3k 2k 1k | 300x150 | o3: Strongest round the Heart's cluster (Melotte 15); some in the Soul. | tip: About 5° across: a short refractor or a camera lens.
North America and Pelican | NGC 7000 and IC 5070 | hii | 4k 2k 3k 2e | 180x120 | o3: Some, mostly round the Cygnus Wall. | s2: Strong along the Pelican's front and the Wall.
Lagoon and Trifid | M8 and M20 | hii | 4k 3k 2k 3k | 150x100 | bb: The Trifid's blue half is starlight on dust: broadband only.
Orion's Belt | Horsehead and Flame|Horsehead and Flame Nebulae | mix | 4k 1k 2k 3k | 120x90 | ha: The red curtain IC 434 behind the Horsehead. | bb: The Flame's orange glow, blue reflection round NGC 2023, and Alnitak's glare.
M81 and M82 | Bode's and Cigar|Bode's and Cigar Galaxies | gal | 3k 1k 1k 4k | 60x40 | ha: M82's red plumes are well worth Hα; M81 has little. | bb: The faint dust (IFN) round both needs dark skies and long hours.
Markarian's Chain | Markarian Chain | gal | 1k 0k 0k 3k | 100x50 | ha: Only faint filaments round M86, in very deep Hα.
Leo Triplet | M65 and M66|Leo Trio | gal | 1k 0k 0k 3k | 60x45 | bb: NGC 3628's long, faint tidal tail needs dark skies and many hours.
Rho Ophiuchi | Rho Ophiuchi Cloud Complex|Rho Oph Complex | rn | 2k 0t 1e 4k | 300x240 | bb: Blue reflection round Rho Oph, yellow round Antares, and dark dust lanes: broadband first. | ha: Red Hα in Sh2-9 round Sigma Scorpii, and a faint glow elsewhere. | tip: About 5° across: a short refractor or a camera lens.
Collinder 399 | Coathanger|Brocchi's Cluster|Al Sufi's Cluster|Cr 399 | oc | 0k 0k 0k 4k | 60x20 | bb: A bright pattern of 5th- and 6th-magnitude stars, not a true cluster: easy with a lens.
Kemble 1 | Kemble's Cascade | oc | 0k 0k 0k 3k | 150x15 | bb: A 2.5° line of stars ending at the small cluster NGC 1502: a lens or a short refractor.
NGC 2169 | Muscleman Cluster|37 Cluster | oc | 1k 0k 0k 3k | 7x7 | bb: Small and bright: its stars spell "37". | ha: No gas of its own: the sky round it glows faintly in Hα.
ESO 350-40 | Cartwheel Galaxy|MCG-06-02-022 | gal | 0e 0t 0t 1e | 1.2x1 | bb: Small and faint (about magnitude 15): a long focal length and many hours. | ha: Its ring is all star birth, but its Hα is redshifted out of a normal filter. | tip: Redshifted: its Hα is near 676 nm, outside most Hα filters (see question 2).
NGC 4151 | Eye of Sauron | gal | 0t 0t 0t 2k | 6x4.5 | bb: A bright core in a faint, wide disc: the "eye" needs long exposures.
NGC 4676 | Mice Galaxies|The Mice|Arp 242 | gal | 0e 0e 0e 1k | 2.5x1 | bb: Two small colliding galaxies with long tails: faint, so a long focal length and many hours. | tip: Redshifted: its Hα falls at 671 nm, outside most Hα filters, so shoot it in L or RGB.
NGC 4567 | Siamese Twins|NGC 4568|Butterfly Galaxies | gal | 0k 0k 0k 2k | 5x3 | ha: Star-forming knots in both: Hα is an optional extra. | tip: Its Hα is redshifted just past a normal 3–7 nm Hα filter, so the filter shows little of it.
NGC 4438 | The Eyes|Eyes Galaxies|NGC 4435 | gal | 1k 0e 1e 2k | 9x4 | ha: Faint Hα filaments trail from NGC 4438 towards M86: very deep Hα only. | s2: The disturbed gas shines as much in SII as in Hα: very deep frames only.
NGC 2537 | Bear Paw Galaxy|Bear's Paw Galaxy|Arp 6 | gal | 2k 1k 1k 1k | 1.7x1.5 | ha: Covered in bright star-forming knots: Hα shows them well. | o3: A starburst dwarf: OIII about half its Hα, SII about a third.
IC 2574 | Coddington's Nebula|Coddington's Galaxy|UGC 5666 | gal | 1k 1e 0e 1k | 13x5 | bb: A faint, ragged dwarf galaxy near M81. | ha: One big star-forming complex at one end shows in Hα. | o3: Its big HII complex is nearly as bright in OIII as in Hα.
WLM | Wolf-Lundmark-Melotte|Wolf-Lundmark-Melotte Galaxy|DDO 221 | gal | 1k 1k 0e 1k | 11x4 | bb: A faint, low dwarf galaxy in Cetus: dark skies and long hours. | ha: A few small star-forming regions. | o3: Its few small nebulae glow about as much in OIII as in Hα.
NGC 4535 | Lost Galaxy|Lost Galaxy of Virgo | gal | 0k 0k 0k 2k | 7x5 | bb: A face-on spiral with low surface brightness: fine in long exposures. | tip: Its Hα is redshifted just past a normal 3–7 nm Hα filter, so the filter shows little of it.
NGC 4194 | Medusa Merger|Medusa Galaxy|Arp 160 | gal | 0k 1e 2e 1k | 1.8x1 | ha: A strong starburst from the merger. | o3: About a fifth of the Hα. | s2: About a third of the Hα. | bb: Small; its faint tidal "hair" needs long hours. | tip: Its Hα is redshifted just past a normal 3–7 nm Hα filter, so the filter shows little of it.
NGC 3184 | Little Pinwheel Galaxy | gal | 1k 0k 0k 2k | 7x7 | ha: Many small star-forming knots in the arms.
UGC 10214 | Tadpole Galaxy|Arp 188 | gal | 0e 0t 0t 1k | 4x1 | bb: Faint (about magnitude 14) with a long tail: a long focal length and many hours. | ha: Redshifted to 677 nm: normal Hα filters miss it; shoot it in RGB.
NGC 2936 | Penguin and Egg|Arp 142|NGC 2937 | gal | 0e 0e 0e 1k | 2.5x1.5 | bb: Small and faint: a long focal length. | tip: Redshifted: its Hα is near 671 nm, outside normal Hα filters. Shoot it in RGB.
PGC 54559 | Hoag's Object | gal | 0e 0k 0k 0k | 0.8x0.8 | bb: Tiny and faint (magnitude 15–16): the ring needs a long focal length, good seeing and many hours. | tip: Redshifted: its Hα is at 684 nm, outside an Hα filter. Broadband only.
NGC 3753 | Copeland's Septet|Hickson 57|HCG 57 | gal | 0e 0t 0t 1k | 4x3 | bb: Seven faint galaxies (magnitude 14–16) in a small group: a long focal length. | tip: Redshifted: its Hα is near 676 nm, outside a normal Hα filter.
NGC 6027 | Seyfert's Sextet|Hickson 79|HCG 79 | gal | 0e 0t 0t 1k | 1.5x1 | bb: A tiny, faint group: a long focal length and good seeing. | tip: Its Hα is redshifted to about 666 nm, outside a normal Hα filter.
NGC 7742 | Fried Egg Galaxy | gal | 1k 0k 0k 2k | 1.7x1.7 | ha: A ring of star birth round the yellow core.
NGC 2442 | Meathook Galaxy | gal | 1e 0t 0t 2k | 6x5 | ha: Star-forming knots along the bent arm.
Leo I | Leo I Dwarf|Regulus Dwarf|UGC 5470 | gal | 0k 0k 0k 1k | 10x8 | bb: A very faint haze of stars just beside Regulus: the star's glare is the problem.
Fornax Dwarf | Fornax Dwarf Galaxy|Fornax dSph | gal | 0k 0k 0k 1e | 20x14 | bb: A wide, very faint haze of stars: dark skies and long hours.
Sculptor Dwarf | Sculptor Dwarf Galaxy|Sculptor dSph | gal | 0t 0t 0t 1k | 40x30 | bb: A wide, very faint haze of stars: dark skies and long hours.
NGC 404 | Mirach's Ghost | gal | 1k 0e 1e 2k | 3.4x3.4 | bb: Next to the bright star Mirach: its glare and reflections are the problem. | ha: Only a faint knot at the centre (a LINER nucleus); SII as strong as Hα there.
NGC 7252 | Atoms for Peace Galaxy|Atoms for Peace|Arp 226 | gal | 0e 0t 0t 1k | 2x1.6 | bb: The faint loops round it need dark skies and long hours. | tip: Redshifted: its Hα is at 667 nm, outside an Hα filter. Broadband only.
UGC 3697 | Integral Sign Galaxy | gal | 0e 0t 0t 1k | 3.5x0.3 | bb: A thin, faint, warped edge-on galaxy: a long focal length. | tip: Redshifted: its Hα is near 663 nm, just outside an Hα filter. Broadband.
NGC 6240 | Starfish Galaxy | gal | 0e 0e 0e 1k | 2x1 | ha: Two merging galaxies with a strong starburst. | tip: Redshifted: its Hα, OIII and SII fall outside normal narrowband filters.
Abell 1656 | Coma Cluster|Coma Galaxy Cluster|ACO 1656 | gal | 0k 0k 0k 1e | 90x90 | bb: Hundreds of faint galaxies round NGC 4874 and NGC 4889: a long focal length shows the most. | tip: Redshifted: its galaxies' Hα is near 671 nm, outside an Hα filter. Broadband only.
Fornax Cluster | Fornax Galaxy Cluster | gal | 0t 0t 0t 2k | 150x120 | bb: NGC 1399, NGC 1365 and NGC 1316 with many smaller galaxies: a wide frame from the south.
Abell 2151 | Hercules Galaxy Cluster|ACO 2151 | gal | 0e 0t 0t 1k | 60x60 | bb: Many small, faint galaxies (magnitude 13–16): a long focal length and many hours. | tip: Redshifted: its spirals' Hα is near 680 nm, outside an Hα filter. Broadband only.
Ju 1 | Soap Bubble Nebula|PN G075.5+01.7 | pn | 1e 1e 0e 0e | 4.3x4.3 | o3: Very faint: one of the hardest planetaries, 20 hours or more. | ha: A faint ring on the bright Hα of the Crescent Nebula's field.
MyCn 18 | Engraved Hourglass Nebula|Etched Hourglass Nebula|Hourglass Nebula|PN MyCn 18|RCW 77 | pn | 3k 2e 0k 1e | 0.3x0.2 | bb: A dot to most rigs: the Hubble hourglass needs far more resolution than ours. | o3: Weaker than Hα as seen through the dust in front.
Egg Nebula | CRL 2688|V1610 Cyg | rn | 0e 0k 0k 1e | 0.4x0.2 | bb: Starlight from a dying star, tiny: a long focal length and good seeing.
Red Rectangle | HD 44179 | rn | 0k 0k 0k 1e | 0.3x0.3 | bb: A 9th-magnitude star with a tiny X round it: a long focal length and good seeing. | ha: Only a tiny ionised core at the star; the X-shaped nebula has no Hα.
Boomerang Nebula | | rn | 0e 0k 0k 1e | 0.3x0.2 | bb: Tiny and faint: a long focal length from the south.
Calabash Nebula | Rotten Egg Nebula|OH 231.8+4.2 | rn | 0e 0t 0t 1e | 0.2x0.1 | bb: Tiny and faint: a long focal length.
Hen 3-1357 | Stingray Nebula|PN Hen 3-1357 | pn | 3k 3k 1k 1e | 0.03x0.03 | bb: Too small to see as more than a star. | o3: Fading fast (five times down 1996–2016), but still as bright as Hα in 2021.
NGC 6741 | Phantom Streak Nebula | pn | 3k 3e 1e 2k | 0.13x0.13 | tip: Small: long focal lengths only.
NGC 6818 | Little Gem Nebula | pn | 3k 4k 1k 2k | 0.4x0.4 | tip: Small: long focal lengths only.
IC 3568 | Lemon Slice Nebula | pn | 3e 4k 0k 1k | 0.3x0.3 | tip: Small: long focal lengths only. | o3: OIII about three times Hα: the main signal.
NGC 1535 | Cleopatra's Eye | pn | 3k 4k 0k 2k | 0.8x0.8 | tip: Small: long focal lengths only. | o3: Several times Hα: a good OIII-first target.
NGC 6572 | Blue Racquetball Nebula|Emerald Nebula | pn | 3k 4k 0k 3k | 0.25x0.25 | tip: Small: long focal lengths only. | o3: Very bright: its green colour is the OIII line. | s2: Almost none: about 1 % of its Hα.
M2-9 | Twin Jet Nebula|Minkowski's Butterfly|Butterfly Nebula (M2-9)|PN M 2-9 | pn | 3k 1e 1e 1e | 1x0.2 | tip: Small: long focal lengths only. | o3: Only in small knots along the axis near the star.
Hen 2-104 | Southern Crab Nebula|PN Hen 2-104 | pn | 2e 1e 1e 1e | 1x0.5 | tip: Small: long focal lengths only.
IC 2220 | Toby Jug Nebula | rn | 1k 0k 0k 2e | 5x3 | bb: Starlight from a red giant on its own dust. | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα.
NGC 2080 | Ghost Head Nebula | hii | 4k 4e 1e 1e | 2.5x2 | tip: In the Large Magellanic Cloud: small, so a long focal length. | o3: Strongest in the western bubble, blown by one hot star.
Dark Doodad Nebula | Sandqvist 149|Dark Doodad | dark | 1m 0k 0k 3k | 180x15 | bb: A long, thin dust lane in Musca. | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
Dark Horse Nebula | Great Dark Horse|Prancing Horse | dark | 1m 0k 0k 4k | 420x300 | bb: Dust lanes (the Pipe and Barnard 72 among them) against the bright Milky Way. | ha: No gas of its own: the sky round it glows faintly in Hα. | tip: About 7° across: a camera lens.
Polaris Flare | | dark | 0k 0k 0k 1k | 360x300 | bb: Faint dust (IFN) lit by the whole Milky Way: dark skies and long hours. The Planck sky shows where it lies.
Cepheus Flare | | dark | 0k 0k 0k 2k | 600x400 | bb: Faint dust with darker knots (the Shark, LDN 1251, vdB 141): dark skies and long hours.
Northern Coal Sack | Northern Coalsack|Cygnus Rift | dark | 2k 0k 1m 3k | 300x300 | bb: Dust lanes against the bright Cygnus Milky Way. | ha: No gas of its own: the Milky Way behind it glows strongly in Hα.
CG 4 | God's Hand|Hand of God|Cometary Globule 4 | dark | 2k 0t 0t 1e | 30x30 | bb: A faint dusty globule with a long tail. | ha: The Gum Nebula's Hα glows round it, and its rim glows faintly red.
"""

LEVEL = re.compile(r"^([0-4-])([kemtu])$")
KINDS = {"hii", "pn", "snr", "wr", "rn", "mix", "gal", "dark", "gc", "oc"}


def parse():
    out, seen = [], set()
    for line in TABLE.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = [p.strip() for p in line.replace(" | | ", " | - | ").split(" | ")]
        name, also, kind, levels = parts[0], parts[1], parts[2], parts[3]
        size = parts[4] if len(parts) > 4 else ""
        notes = parts[5:]
        if name in seen:
            continue                         # listed twice by mistake: the first wins
        seen.add(name)
        if kind not in KINDS:
            raise SystemExit(f"{name}: unknown kind {kind}")
        lv = levels.split()
        if len(lv) != 4:
            raise SystemExit(f"{name}: needs four levels")
        gas = []
        for x in lv:
            m = LEVEL.match(x)
            if not m:
                raise SystemExit(f"{name}: bad level {x}")
            gas.append([None if m[1] == "-" else int(m[1]), m[2]])
        entry = {"n": name, "k": kind, "g": gas}
        if also and also != "-":
            entry["a"] = [a.strip() for a in also.split("|") if a.strip()]
        if size and size != "-":
            a, b = size.lower().split("x")
            entry["s"] = [float(a), float(b)]
        for note in notes:
            key, _, text = note.partition(":")
            if key.strip() not in {"ha", "o3", "s2", "bb", "tip"} or not text.strip():
                raise SystemExit(f"{name}: bad note {note!r}")
            entry.setdefault("t", {})[key.strip()] = text.strip()
        out.append(entry)
    return out


CATALOGUE = pathlib.Path(__file__).resolve().parent / "catalogue-targets.tsv"


def squash(name):
    return re.sub(r"[^a-z0-9]", "", name.lower())


def catalogue(taken):
    """The catalogue targets (tools/catalogue-targets.tsv): checked levels and sizes, no notes."""
    out = []
    for line in CATALOGUE.read_text().splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        name, also, kind, levels, size = line.split("\t")[:5]
        names = [name, *[a for a in also.split("|") if a]]
        if any(squash(n) in taken for n in names):
            continue                         # the hand-checked entry wins
        if kind not in KINDS:
            raise SystemExit(f"{name}: unknown kind {kind}")
        gas = []
        for x in levels.split():
            m = LEVEL.match(x)
            if not m:
                raise SystemExit(f"{name}: bad level {x}")
            gas.append([None if m[1] == "-" else int(m[1]), m[2]])
        entry = {"n": name, "k": kind, "g": gas}
        if len(names) > 1:
            entry["a"] = names[1:]
        a, b = size.split("x")
        entry["s"] = [float(a), float(b)]
        taken.update(squash(n) for n in names)
        out.append(entry)
    return out


def main():
    items = parse()
    taken = {squash(n) for e in items for n in [e["n"], *e.get("a", [])]}
    items += catalogue(taken)
    path = pathlib.Path(__file__).resolve().parent.parent / "data" / "gases.json"
    path.write_text(json.dumps({
        "about": "What targets glow in: popular ones checked by hand with notes, then catalogue targets (tools/build_gases.py).",
        "format": "n name, a other names, k kind, g [[level 0-4 or null, k known | e estimated | m measured | t from type | u not known] x Hα, OIII, SII, broadband], s size arcmin, t notes",
        "objects": items,
    }, ensure_ascii=False, separators=(",", ":")) + "\n")
    known = sum(1 for e in items for lv, s in e["g"] if s == "k")
    print(f"{len(items)} objects, {known} of {len(items) * 4} levels known -> {path} ({path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
