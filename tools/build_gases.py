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
it), t = from type (what this kind of object nearly always shows; not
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
M42 | NGC 1976|Orion Nebula|Sh2-281 | hii | 4k 3k 2k 4e | 85x60 | o3: Bright round the Trapezium, from its hot O stars. | s2: Along the outer edges and the dark bay. | tip: Bright core: needs short frames as well as long ones (HDR).
M43 | NGC 1982|De Mairan's Nebula | hii | 4k 3k 3k 3e | 20x15 | o3: Weaker than in M42 next door: lit by one cooler star.
NGC 1977 | Running Man Nebula|Sh2-279 | mix | 3k -u -u 4e | 20x10 | ha: Its HII region (Sh2-279) glows strongly behind the blue. | bb: Blue reflection: broadband shows it best.
M78 | NGC 2068 | rn | 1k 0k 1k 4k | 8x6 | bb: Blue reflection with dark dust; Barnard's Loop nearby is Hα.
IC 434 | Horsehead Nebula|Barnard 33 | hii | 4k 1k 2k 2e | 60x10 | ha: The glowing curtain behind the Horsehead. | o3: Faint and patchy.
NGC 2024 | Flame Nebula|Sh2-277 | mix | 3k 1k -u 3e | 30x30 | bb: Orange-yellow in RGB, with dust lanes.
Sh2-276 | Barnard's Loop | hii | 3k 1k 1k 1e | 600x200 | o3: Very faint.
Sh2-264 | Lambda Orionis Ring|Angelfish Nebula | hii | 3k 1k 1k 1e | 300x300 | o3: Some in the middle, round Lambda Orionis.
NGC 1499 | California Nebula|Sh2-220 | hii | 4k 1k 2k 1e | 160x40 | o3: Faint: lit by one cooler O star (Xi Persei).
IC 405 | Flaming Star Nebula|Sh2-229|Caldwell 31 | mix | 4k 1k 2k 3e | 50x30 | bb: Blue reflection round AE Aurigae, red Hα beyond.
IC 410 | Tadpoles|Sh2-236 | hii | 4k 3k 3k 1e | 40x30 | o3: Strong round the Tadpoles.
IC 417 | Spider Nebula|Sh2-234 | hii | 4k 1k 2k 1e | 13x10
NGC 1931 | Fly Nebula|Sh2-237 | mix | 3k 1k -u 2e | 4x4
Sh2-235 | | hii | 3k 1t 2t 1e | 40x30
IC 443 | Jellyfish Nebula|Sh2-248 | snr | 4k 2k 3k 1e | 50x40 | o3: Some along the bright rim. | s2: Strong, as in every supernova remnant.
Sh2-240 | Simeis 147|Spaghetti Nebula | snr | 3k 1k 3k 1e | 200x180 | o3: Very faint.
NGC 2237 | Rosette Nebula|Sh2-275|Caldwell 49 | hii | 4k 3k 3k 2e | 80x60 | o3: Strong in the middle, from the cluster's O stars.
NGC 2174 | Monkey Head Nebula|Sh2-252 | hii | 4k 2k 3k 1e | 40x30
NGC 2264 | Cone Nebula|Christmas Tree Cluster|Fox Fur Nebula|Sh2-273 | mix | 4k 1k 2k 3e | 60x40 | bb: Blue reflection near the cluster, and dust. | o3: Faint.
IC 2177 | Seagull Nebula|Sh2-292|Sh2-296 | hii | 4k 1k 2k 2e | 120x40
Sh2-308 | Dolphin Head Nebula | wr | 1k 4e 0e 0e | 40x40 | ha: Little. | o3: The whole bubble, blown by the Wolf-Rayet star WR 6.
NGC 2359 | Thor's Helmet|Sh2-298 | wr | 4k 4k 2k 1e | 16x8 | o3: As bright as Hα: blue-green helmet.
Sh2-261 | Lower's Nebula | hii | 3k 1k 2k 1e | 40x30
Sh2-274 | Medusa Nebula|Abell 21|PN A66 21 | pn | 3k 3k 2k 0e | 12x10
NGC 2392 | Eskimo Nebula|Caldwell 39 | pn | 2e 4e 0e 2k | 1x1
Sh2-284 | | hii | 3k 1t 2t 1e | 50x50
Sh2-301 | | hii | 3k 2t 2t 1e | 10x10
Sh2-302 | | hii | 3t 1t 1t 1e | 15x15
NGC 2467 | Skull and Crossbones Nebula|Sh2-311 | hii | 4k 3e 2e 1e | 16x16
NGC 2440 | | pn | 3k 4e 2e 1k | 1x1

# ---- Cassiopeia, Perseus, Cepheus ----
IC 1805 | Heart Nebula|Sh2-190 | hii | 4k 3k 2k 1e | 150x150 | o3: Good in the middle, round the cluster Melotte 15.
IC 1795 | Fishhead Nebula | hii | 4k 2k 3k 1e | 30x20
IC 1848 | Soul Nebula|Sh2-199 | hii | 4k 2k 2k 1e | 150x75 | o3: Some, round its two clusters.
NGC 281 | Pacman Nebula|Sh2-184 | hii | 4k 2k 2k 1e | 35x30
NGC 7635 | Bubble Nebula|Sh2-162|Caldwell 11 | hii | 4k 3k 2k 1e | 15x8 | o3: The bubble itself. | tip: The bubble is small; the cloud round it is large.
Sh2-157 | Lobster Claw Nebula | hii | 4k 1t 2k 1e | 60x50
NGC 7538 | Sh2-158 | hii | 4k 1t 2t 1e | 9x9
NGC 7822 | Sh2-171|Cederblad 214 | hii | 4k 2k 3k 1e | 100x60 | o3: Some, round the middle and the dark pillars. | tip: The pillars stand out in SII.
NGC 7380 | Wizard Nebula|Sh2-142 | hii | 4k 2k 3k 1e | 25x20
Sh2-155 | Cave Nebula|Caldwell 9 | mix | 3k 1k 2k 2e | 50x30 | bb: Dust and a blue reflection edge.
IC 1396 | Elephant's Trunk Nebula|Sh2-131 | hii | 4k 2k 3k 1e | 170x140 | o3: Across the middle, from the O star HD 206267.
Sh2-132 | Lion Nebula | hii | 3k 2t 2t 1e | 90x60 | o3: Two Wolf-Rayet stars light it: likely some.
Sh2-129 | Flying Bat Nebula|Ou 4|Squid Nebula | hii | 3k 1k 2k 1e | 140x120 | o3: Only the Squid (Ou 4) inside it: very faint, 20 hours or more.
Sh2-136 | Ghost Nebula|vdB 141 | rn | 0k 0k 0k 2k | 15x15 | bb: Faint brown dust with a little reflection.
IC 59 | Gamma Cassiopeiae Nebula|Sh2-185|IC 63 | mix | 3k 0k 1k 3e | 60x40 | ha: Red in IC 63. | bb: Blue reflection in IC 59.
Sh2-188 | Dolphin's Tail | pn | 3k 2k 1t 0e | 10x8
Sh2-174 | | pn | 2e 3e 0t 0e | 10x10
NGC 7023 | Iris Nebula|Caldwell 4 | rn | 0k 0k 0k 4k | 18x18 | bb: Blue reflection in a field of brown dust.
IC 5146 | Cocoon Nebula|Sh2-125|Caldwell 19 | mix | 3k 0k -u 3e | 12x12 | tip: The dark lane Barnard 168 runs from it.
NGC 7129 | | rn | 1k 0k 0k 3k | 8x8
Sh2-173 | | hii | 3k 1t 1t 1e | 30x30
Sh2-170 | | hii | 3k 1t 1t 1e | 15x15
Sh2-202 | | hii | 3k 1t 1t 1e | 120x30
Sh2-216 | | pn | 2e 1e 0t 0e | 100x100 | o3: Very faint; one of the largest planetaries in the sky.
NGC 1491 | Fossil Footprint Nebula|Sh2-206 | hii | 4k 2t 2t 1e | 25x25
NGC 1333 | | rn | 1k 0k 0k 3k | 10x10 | ha: Tiny red jets (Herbig-Haro objects).
IC 348 | | rn | 1k 0k 0k 3k | 10x10 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα.
M76 | NGC 650|Little Dumbbell | pn | 3k 3k 3k 1k | 3x2
NGC 1514 | Crystal Ball Nebula | pn | 3k 3k 1t 1k | 2x2
NGC 40 | Bow-Tie Nebula|Caldwell 2 | pn | 3e 1e 1e 2k | 1x1 | o3: Weak: its central star is cool for a planetary.
NGC 6543 | Cat's Eye Nebula|Caldwell 6 | pn | 2k 4k 1k 2k | 1x1 | o3: The bright core; a very faint outer halo needs long hours.
NGC 7139 | | pn | 2t 3t 0t 0e | 1x1
NGC 1501 | | pn | 3k 4k 0t 1k | 1x1
Sh2-224 | | snr | 2t 1t 2t 0e | 50x50
CTB 1 | Medulla Nebula|Abell 85|PN A66 85 | snr | 2k 2k 2k 0e | 40x35 | o3: The shell stands out, but it's faint.
HFG1 | PN HFG 1|PK 136+05.1 | pn | 2k 2k 1t 0e | 20x20

# ---- Cygnus, Lyra, Vulpecula, Lacerta, Cepheus border ----
NGC 7000 | North America Nebula|Sh2-117|Caldwell 20 | hii | 4k 2k 2k 2e | 120x100 | o3: Some, mostly round the Cygnus Wall. | s2: Clear along the Wall and the dark edges.
IC 5070 | Pelican Nebula | hii | 4k 2k 3k 1e | 60x50 | s2: Strong along the Pelican's bright front.
NGC 6960 | Veil Nebula|NGC 6992|NGC 6995|NGC 6979|Pickering's Triangle|Sh2-103|Cygnus Loop | snr | 4k 4k 3k 1e | 210x160 | o3: As bright as Hα, often just outside it. | s2: Strong, as in every supernova remnant.
NGC 6888 | Crescent Nebula|Sh2-105|Caldwell 27 | wr | 4k 3k 2k 1e | 18x13 | o3: A shell just outside the Hα: give it plenty of time.
IC 1318 | Sadr Region|Butterfly Nebula|Sh2-108 | hii | 4k 1k 3k 1e | 240x180 | o3: Faint, in patches.
Sh2-101 | Tulip Nebula | hii | 4k 2k 2k 1e | 16x9 | o3: Some, with the blue arc of the Cygnus X-1 shock nearby.
NGC 6914 | | mix | 3k 0k 1k 3e | 10x10 | bb: Blue reflection among red Hα.
Sh2-112 | | hii | 3k 1t 2t 1e | 15x15
Sh2-115 | | hii | 3k 1t 2t 1e | 40x30
Sh2-119 | | hii | 3k 1t 2t 1e | 60x60
Sh2-106 | Celestial Snow Angel | hii | 3k 1t 1t 1e | 3x1
Sh2-86 | NGC 6820 | hii | 3k 1t 2t 1e | 40x30
Sh2-88 | | hii | 3t 1t 1t 1e | 18x6
NGC 7026 | | pn | 2t 3t 1t 0k | 1x1
NGC 6826 | Blinking Planetary|Caldwell 15 | pn | 1e 4e 0e 2k | 1x1
M57 | NGC 6720|Ring Nebula | pn | 3k 4e 1e 2k | 4x3 | ha: The red outer ring, and very faint loops beyond. | o3: The blue-green inside.
M27 | NGC 6853|Dumbbell Nebula | pn | 3k 4k 2k 2k | 8x6 | ha: The bright wings, and a faint outer halo. | o3: The apple-core shape.
NGC 6781 | | pn | 3k 3k 1t 1k | 2x2
NGC 7008 | Fetus Nebula | pn | 3k 3k 1t 1k | 2x1
NGC 7048 | | pn | 2t 3t 1t 1k | 1x1
NGC 7662 | Blue Snowball|Caldwell 22 | pn | 1e 4e 0e 2k | 1x1
M1 | NGC 1952|Crab Nebula|Sh2-244 | snr | 4k 3k 3k 2e | 7x5 | bb: A blue glow of its own (synchrotron light) under the filaments. | tip: SHO for the filaments, RGB for the blue glow.
NGC 6857 | Sh2-100 | hii | 3t 1t 1t 1e | 5x5
Sh2-104 | | hii | 3k 1t 2t 1e | 7x7
NGC 6842 | Sh2-95 | pn | 2t 3t 0t 0k | 1x1
G65.3+5.7 | SNR G065.3+05.7 | snr | 1k 2k 1t 0e | 270x200

# ---- Sagittarius, Scorpius, Serpens, Ophiuchus, Scutum, Aquila ----
M8 | NGC 6523|Lagoon Nebula|Sh2-25 | hii | 4k 2e 2e 3e | 90x40 | o3: Bright in the middle, round the Hourglass.
M20 | NGC 6514|Trifid Nebula|Sh2-30 | mix | 3k 2e 1e 3e | 28x28 | bb: The blue reflection half is broadband only.
M16 | NGC 6611|Eagle Nebula|Sh2-49|IC 4703 | hii | 4k 2k 3k 2e | 35x28 | s2: The Pillars of Creation stand out in SII.
M17 | NGC 6618|Omega Nebula|Swan Nebula|Sh2-45 | hii | 4k 3k 2k 3e | 46x37
Sh2-54 | | hii | 3k 1t 1t 1e | 140x60
NGC 6559 | | mix | 3k 1t 1t 2e | 15x10
IC 4604 | Rho Ophiuchi Nebula | rn | 1k 0e 0e 4k | 60x25 | bb: Blue, yellow and dark dust round Antares and Rho Oph. | tip: Sh2-9 round Sigma Sco nearby adds red Hα. | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα.
Sh2-27 | Zeta Ophiuchi Nebula | hii | 3k 0k 1k 1e | 600x600 | o3: None to speak of.
Sh2-9 | | hii | 3k 0t 1t 1e | 90x90
IC 4592 | Blue Horsehead Nebula | rn | 1k 0e 0e 3k | 150x90 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα.
NGC 6334 | Cat's Paw Nebula|Sh2-8 | hii | 4k 2e 3e 1e | 35x20
NGC 6357 | Lobster Nebula|War and Peace Nebula|Sh2-11 | hii | 4k 3e 3e 1e | 50x40
IC 4628 | Prawn Nebula | hii | 4k 2e 3e 1e | 90x60
NGC 6302 | Bug Nebula|Butterfly Nebula|Caldwell 69|Sh2-6 | pn | 4k 3e 3e 1k | 2x1
NGC 6188 | Rim Nebula|Fighting Dragons of Ara | hii | 4k 2e 3e 1e | 60x40
NGC 6164 | Dragon's Egg | wr | 3e 3e 2t 1e | 6x4
Sh2-68 | | pn | 2t 3k 0t 0e | 7x7
NGC 6781 | | pn | 3k 3k 1t 1k | 2x2
NGC 6751 | Glowing Eye Nebula | pn | 3k 3k 1t 1k | 1x1
NGC 7009 | Saturn Nebula|Caldwell 55 | pn | 3k 4e 0e 2k | 1x1
NGC 7293 | Helix Nebula|Caldwell 63 | pn | 4k 4e 1e 1e | 25x25 | ha: The red outer ring. | o3: The blue-green middle.
NGC 6726 | Corona Australis Nebula|NGC 6727|NGC 6729 | rn | 1k 0e 0e 4e | 60x40

# ---- Southern sky ----
NGC 3372 | Carina Nebula|Eta Carinae Nebula|Caldwell 92 | hii | 4k 4e 3e 3e | 120x120
NGC 3324 | Gabriela Mistral Nebula | hii | 4k 2e 2e 2e | 16x14
IC 2944 | Running Chicken Nebula|Lambda Centauri Nebula | hii | 4k 2e 2e 1e | 75x45
NGC 3576 | Statue of Liberty Nebula|NGC 3579|NGC 3581 | hii | 4k 3e 2e 2e | 20x15
NGC 3603 | | hii | 4k 3e 2e 2e | 12x12
NGC 2070 | Tarantula Nebula|30 Doradus|Caldwell 103 | hii | 4k 4e 3e 3e | 40x25
NGC 2736 | Pencil Nebula | snr | 3k 3e 2e 1e | 30x7 | tip: Part of the Vela remnant.
Vela SNR | Vela Supernova Remnant | snr | 3e 3e 2e 1e | 480x480
Gum Nebula | Gum 12 | hii | 3e 1e 1e 1e | 2400x2400
RCW 86 | | snr | 2e 2e 2e 0e | 40x40
RCW 58 | | wr | 3e 2e 1t 1e | 9x6
NGC 5189 | Spiral Planetary | pn | 3k 4e 2e 1k | 2x1
NGC 3132 | Eight-Burst Nebula|Southern Ring | pn | 3k 4e 1e 2k | 1x1
NGC 2818 | | pn | 3k 4e 2e 1e | 2x1
NGC 3242 | Ghost of Jupiter|Caldwell 59 | pn | 3k 4e 0e 2k | 1x1
NGC 246 | Skull Nebula|Caldwell 56 | pn | 3k 4k 0k 2k | 4x4
NGC 3918 | Blue Planetary | pn | 3k 4e 0e 2k | 1x1

# ---- Planetary nebulae that are OIII bubbles ----
Abell 39 | PN A66 39|PK 047+42.1 | pn | 1k 2k 0k 0e | 3x3 | o3: A thin round shell, almost only OIII.
Abell 7 | PN A66 7 | pn | 1k 2k 1t 0e | 13x13
Jones-Emberson 1 | PN JnEr 1|PK 164+31.1 | pn | 2e 3e 0t 0e | 7x7
NGC 2346 | | pn | 2k 2k 1t 1e | 1x1
IC 1295 | | pn | 2t 3t 0t 0k | 2x2
NGC 6210 | | pn | 1e 4e 0t 2k | 1x1

# ---- Galaxies with notable Hα (all galaxies are broadband first) ----
M31 | NGC 224|Andromeda Galaxy | gal | 1k 0k 0k 4k | 190x60 | ha: Pink knots of star birth along the arms. | o3: None in the galaxy; a very faint arc beside it needs dozens of hours.
M33 | NGC 598|Triangulum Galaxy | gal | 2k 1e 1e 4k | 70x40 | ha: Many bright knots. | o3: NGC 604, its giant star-forming region, shows OIII.
M101 | NGC 5457|Pinwheel Galaxy | gal | 1k 0t 0t 4k | 29x27 | ha: Bright knots in the arms.
M51 | NGC 5194|Whirlpool Galaxy | gal | 1k 0t 0t 4k | 11x8
M81 | NGC 3031|Bode's Galaxy | gal | 1k 0k 0k 4k | 27x14
M82 | NGC 3034|Cigar Galaxy | gal | 3k 1e 1e 4k | 11x5 | ha: Red plumes blown out of the middle by star birth: well worth Hα.
NGC 253 | Sculptor Galaxy|Caldwell 65 | gal | 1k 0k 0k 4k | 27x7
M83 | NGC 5236|Southern Pinwheel | gal | 2k 0t 0t 4k | 13x12
NGC 6946 | Fireworks Galaxy|Caldwell 12 | gal | 2k 0t 0t 3k | 11x10
IC 342 | Caldwell 5 | gal | 1e 0t 0t 3k | 21x21
M106 | NGC 4258 | gal | 2k 0k 0k 4k | 19x8 | ha: Two odd red arms from its active core.
NGC 2403 | Caldwell 7 | gal | 1k 0t 0t 4k | 22x12
M63 | NGC 5055|Sunflower Galaxy | gal | 1t 0t 0t 4k | 13x7
NGC 4631 | Whale Galaxy|Caldwell 32 | gal | 1t 0t 0t 3k | 15x3
NGC 891 | Caldwell 23 | gal | 0k 0k 0k 3k | 14x3
M64 | NGC 4826|Black Eye Galaxy | gal | 0t 0k 0k 4k | 10x5

# ---- Reflection and dark ----
M45 | Pleiades|Melotte 22 | rn | 0k 0k 0k 3k | 120x120 | bb: Blue starlight on dust, and faint dust all round. | tip: Narrowband shows the stars and nothing else.
IC 2118 | Witch Head Nebula | rn | 1k 0k 0k 3e | 180x60 | ha: The nebula is starlight on dust; the sky round it glows faintly in Hα.
vdB 152 | Ced 201 | rn | 0e 0e 0e 3k | 5x5
NGC 1999 | | rn | 1e 0e 0e 3e | 2x2
NGC 1435 | Merope Nebula | rn | 0k 0k 0k 4k | 30x30
IC 2169 | | rn | 0t 0e 0e 3e | 20x20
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
M74 | NGC 628|Phantom Galaxy | gal | 2k 0t 0t 2k | 10x9
M77 | NGC 1068|Cetus A | gal | 1e 0t 0t 3k | 7x6 | bb: A faint outer ring needs long hours.
M94 | NGC 4736 | gal | 1k 0k 0k 3k | 11x9 | bb: Its faint outer ring needs dark skies and long hours.
M100 | NGC 4321 | gal | 2k 0k 0k 2k | 7x6
M108 | NGC 3556 | gal | 1e 0t 0t 2k | 9x2
M109 | NGC 3992 | gal | 1e 0t 0t 2k | 8x5
M49 | NGC 4472 | gal | 0k 0k 0k 3k | 10x8
M58 | NGC 4579 | gal | 0k 0k 0k 2k | 6x5
M60 | NGC 4649 | gal | 0e 0t 0t 3k | 7x6
M61 | NGC 4303 | gal | 2k 0t 0t 2k | 7x6
M88 | NGC 4501 | gal | 1k 0k 0k 2k | 7x4
M90 | NGC 4569 | gal | 0k 0k 0k 2k | 10x4
M91 | NGC 4548 | gal | 1t 0k 0k 2k | 5x4
M95 | NGC 3351 | gal | 1k 0k 0k 2k | 7x5 | ha: A ring of star-forming knots round the core.
M96 | NGC 3368 | gal | 1t 0k 0k 2k | 8x5
M98 | NGC 4192 | gal | 1t 0k 0k 2k | 10x3
M99 | NGC 4254 | gal | 2k 0t 0t 2k | 5x5
M105 | NGC 3379 | gal | 0e 0t 0t 3k | 5x5
M110 | NGC 205 | gal | 0e 0t 0t 3k | 22x13
M32 | NGC 221 | gal | 0e 0t 0t 3k | 9x7
NGC 7331 | Caldwell 30 | gal | 1e 0t 0t 3k | 10x4
NGC 2841 | | gal | 1t 0t 0t 3k | 8x4
NGC 4216 | | gal | 0k 0k 0k 2k | 8x2
NGC 5128 | Centaurus A|Caldwell 77 | gal | 2k 1k 0k 4k | 26x20 | ha: Star-forming knots along the dust lane, and faint filaments far out along the jet. | o3: Faint filaments far outside the galaxy along the jet: tens of hours.
NGC 4945 | Caldwell 83 | gal | 1t 0k 0k 3k | 20x4
NGC 1365 | Great Barred Spiral Galaxy | gal | 1e 0t 0t 3k | 12x6
NGC 300 | Caldwell 70 | gal | 2k 0t 0t 2k | 22x15
NGC 55 | Caldwell 72 | gal | 2k 0t 0t 3k | 32x6
NGC 2997 | | gal | 2e 0t 0t 2k | 10x7
NGC 1316 | Fornax A | gal | 0e 0t 0t 3k | 12x9 | bb: Faint shells and loops round it in deep frames.
Stephan's Quintet | Hickson 92|HCG 92 | gal | 1t 0t 0t 1e | 4x3
NGC 4038 | Antennae Galaxies|NGC 4039|Caldwell 60 | gal | 2e 0t 0t 2k | 5x3 | bb: The long, faint tails need dark skies and many hours.
NGC 5907 | Splinter Galaxy | gal | 0t 0t 0t 2k | 13x1 | bb: A very faint tidal stream loops round it: tens of hours.
NGC 4244 | Caldwell 26 | gal | 1t 0t 0t 2k | 16x2
NGC 4449 | Caldwell 21 | gal | 3k 1e 1t 2k | 6x4 | ha: A starburst: bright red star-forming knots all over it.
NGC 4395 | | gal | 1k 0t 0t 1k | 13x11
NGC 2903 | | gal | 2k 0k 0k 3k | 13x6
NGC 3521 | | gal | 1t 0t 0t 3k | 11x5
NGC 4725 | | gal | 1t 0k 0k 2k | 11x8
NGC 7479 | Caldwell 44 | gal | 1t 0t 0t 2k | 4x3
NGC 1300 | | gal | 1t 0t 0t 2k | 6x4
NGC 5033 | | gal | 1t 0t 0t 2k | 11x5
NGC 4236 | Caldwell 3 | gal | 1t 0t 0t 1k | 22x7
NGC 6822 | Barnard's Galaxy|Caldwell 57 | gal | 3k 1e 1t 1k | 16x14 | ha: Dozens of red star-forming regions; the brightest (Hubble V and X) are bright. | o3: Its brightest nebulae show OIII too.
IC 1613 | Caldwell 51 | gal | 2e 0t 0t 1k | 16x15
NGC 185 | Caldwell 18 | gal | 0e 0t 0t 2k | 12x10
NGC 147 | Caldwell 17 | gal | 0e 0t 0t 1k | 13x8
NGC 4656 | Hockey Stick Galaxy | gal | 1t 0t 0t 2k | 15x3
NGC 3115 | Caldwell 53 | gal | 0k 0k 0k 3k | 7x3
NGC 5866 | M102 | gal | 0e 0t 0t 3k | 6x3
NGC 3718 | | gal | 0t 0t 0t 2k | 8x4
NGC 2683 | UFO Galaxy | gal | 0t 0k 0k 3k | 9x2
NGC 247 | Caldwell 62 | gal | 1t 0t 0t 2k | 21x7
NGC 1097 | Caldwell 67 | gal | 2e 0t 0t 3k | 9x6 | ha: A bright ring of star-forming knots round the core.
NGC 1566 | Spanish Dancer Galaxy | gal | 2e 0t 0t 3k | 8x7
LMC | Large Magellanic Cloud | gal | 4k 3e 2e 4e | 650x550 | ha: Hundreds of nebulae; the Tarantula (30 Doradus) is the brightest.
SMC | Small Magellanic Cloud|NGC 292 | gal | 3k 2e 1e 4e | 320x185 | ha: Its nebulae, brightest round NGC 346.

# ---- More planetaries (most too small for the survey to read) ----
M97 | NGC 3587|Owl Nebula | pn | 3k 4k 1t 1k | 3.4x3.3
Sh2-290 | Abell 31|PN A66 31 | pn | 2k 2k 1t 0e | 16x15 | tip: Very faint: Hα and OIII for many hours each.
Abell 33 | PN A66 33 | pn | 2k 3k 0t 0e | 4.5x4.5 | bb: A round shell with a bright star on its edge, like a diamond ring.
Abell 35 | Sh2-313|PN A66 35 | pn | 2k 2e 0t 0e | 12x12 | o3: A bow shock round its central star.
Abell 70 | PN A66 70 | pn | 2k 2e 0t 0e | 0.7x0.7 | bb: A galaxy shows through its ring, like a diamond.
Abell 78 | PN A66 78 | pn | 1k 2k 0t 0e | 1.8x1.8
Sh2-200 | HDW 2|Bear Claw Nebula | pn | 2k 2k 1t 0e | 6x6 | o3: The centre is mostly OIII, with fainter Hα round it. | tip: Very faint: Hα and OIII for 20 hours or more.
Sh2-116 | Abell 71|PN A66 71 | pn | 3k 2k 2t 0e | 2x2 | o3: Clear OIII inside the shell, though it may be an HII region rather than a planetary.
Sh2-176 | | pn | 1k 1t 0t 0e | 10x10 | tip: Faint and mostly Hα; it barely shows in RGB.
NGC 6309 | Box Nebula | pn | 2t 3t 0t 1k | 1.1x0.5
NGC 2371 | NGC 2372 | pn | 2e 3e 1t 1k | 1.2x0.9
IC 418 | Spirograph Nebula | pn | 3k 1e 1t 2k | 0.2x0.2
IC 4406 | Retina Nebula | pn | 3k 3e 1t 1k | 1.7x0.7
NGC 6369 | Little Ghost Nebula | pn | 3k 3e 1t 1k | 0.5x0.5
NGC 6445 | | pn | 3k 3e 1t 1k | 0.6x0.5
NGC 6537 | Red Spider Nebula | pn | 3k 2e 2e 0k | 0.2x0.2
NGC 2438 | | pn | 3k 3k 0t 1k | 1.3x1.3 | bb: In front of the open cluster M46.
NGC 2022 | | pn | 3k 3e 0t 1k | 0.3x0.3
IC 289 | | pn | 2t 3t 0t 0k | 0.6x0.5
NGC 4361 | | pn | 3k 3e 0t 1k | 1.9x1.9
NGC 6905 | Blue Flash Nebula | pn | 3k 3e 0t 1k | 0.7x0.5
NGC 6563 | | pn | 2t 3t 0t 0k | 0.8x0.6
NGC 5882 | | pn | 2t 3t 0t 1k | 0.2x0.2
IC 5148 | Spare Tyre Nebula | pn | 1e 3e 0t 1e | 2x2

# ---- More supernova remnants and emission ----
Puppis A | SNR G260.4-03.4 | snr | 2k 2e 1t 0e | 60x50 | tip: Faint: tens of hours in Hα and OIII. | ha: Faint filaments of its own, against the brighter Hα of the Vela remnant and Gum Nebula round it.
W50 | Manatee Nebula|SNR G039.7-02.0 | snr | 2k 1t 1t 0e | 120x60
CTA 1 | SNR G119.5+10.2 | snr | 1k 1k 1t 0e | 100x100 | tip: Very faint Hα and OIII filaments: tens of hours.
G156.2+5.7 | SNR G156.2+05.7 | snr | 1k 1t 0t 0e | 110x110 | tip: One of the faintest remnants: very long Hα.
Sh2-114 | Flying Dragon Nebula | hii | 2k 0k 1k 0e | 60x30 | o3: Almost none, so SHO pictures come out yellow. | tip: Hα and SII (an HSO palette) rather than OIII.
Simeis 57 | Propeller Nebula|DWB 111 | hii | 3k 1k 2k 1e | 60x30 | o3: Weak, mostly in one patch east of the main body.
NGC 1579 | Northern Trifid Nebula | mix | 3k 0k 1t 3e | 10x8
RCW 49 | Gum 29 | hii | 4k 3e 2t 1e | 90x60
NGC 2035 | Dragon's Head Nebula | hii | 3k 2e 2t 1e | 10x8 | bb: In the Large Magellanic Cloud.
NGC 2014 | | hii | 3e 2t 2t 1e | 5x5 | bb: In the Large Magellanic Cloud.
NGC 1763 | N11|Bean Nebula | hii | 3e 2e 2t 1e | 5x5 | bb: In the Large Magellanic Cloud.

# ---- More reflection ----
NGC 2023 | | rn | 2k 0k 1k 3k | 10x10 | ha: The Hα is from IC 434 beside it.
NGC 1788 | | rn | 2k 0k 0k 3k | 8x8 | ha: Faint red glow round the blue in deep pictures.
IC 447 | | rn | 1k 0k 0k 3k | 25x20
IC 446 | | rn | 1t 0k 0k 3e | 5x4
vdB 1 | | rn | 1t 0k 0k 2k | 5x5
vdB 14 | | rn | 1t 0k 0k 2k | 10x10
vdB 15 | | rn | 0t 0k 0k 2k | 10x10
vdB 123 | | rn | 0k 0k 0k 2k | 10x10
vdB 126 | | rn | 0k 0k 0k 2k | 3x3
vdB 31 | | rn | 0k 0k 0k 2k | 5x5
IC 4603 | | rn | 0k 0e 0e 3k | 20x15
IC 4601 | | rn | 0k 0e 0e 3k | 20x10
IC 5076 | | rn | 1t 0k 0k 3k | 7x7
IC 1287 | | rn | 1t 0k 0k 2k | 20x20
IC 2087 | | rn | 0k 0k 0k 2e | 4x4
IC 2631 | | rn | 0k 0e 0e 3e | 7x7
NGC 1555 | Hind's Variable Nebula|Sh2-238 | rn | 1t 0e 0e 2k | 1x1 | bb: Changes brightness over months, with T Tauri.
NGC 2261 | Hubble's Variable Nebula|Caldwell 46 | rn | 2k 0e 0e 3e | 2x1 | bb: Changes shape over weeks, with R Monocerotis. | ha: The nebula is starlight on dust; the sky round it glows clearly in Hα.
NGC 2245 | | rn | 0t 0e 0e 2e | 2x2
NGC 2170 | | rn | 1t 0k 0k 3k | 3x3
NGC 5367 | | rn | 0t 0e 0e 2e | 4x4 | bb: With the cometary globule CG 12.
LBN 777 | Baby Eagle Nebula | rn | 0k 0k 0k 2e | 20x20 | bb: Faint dust and reflection: dark skies and long hours.

# ---- Dark clouds: RGB is how well the dust shows against the stars and sky
# behind it; Hα is any glow behind or round it. ----
LDN 1251 | | dark | 0k 0k 0k 3k | 50x20 | bb: Thick dust with small red Herbig-Haro objects, and faint dust (IFN) round it.
LDN 1235 | Shark Nebula | dark | 0k 0k 0k 3k | 60x30 | bb: Faint dust and small reflection nebulae: dark skies and long hours.
B150 | LDN 1082|Seahorse Nebula | dark | 0k 0k 0k 2k | 60x20
LDN 673 | | dark | 0k 0k 0k 3k | 60x40 | bb: Dark lanes against a rich Milky Way star field.
B72 | Snake Nebula | dark | 0k 0k 0k 3k | 15x15
B143 | Barnard's E|B142 | dark | 0k 0k 0k 3k | 60x40
LDN 1622 | Boogeyman Nebula | dark | 3k 0t 1e 3k | 20x10 | ha: Red Hα from Barnard's Loop all round it.
Pipe Nebula | B59|B65|B66|B67|B78 | dark | 0k 0k 0k 3k | 400x120
B68 | | dark | 0k 0k 0k 3k | 4x4
B86 | Ink Spot Nebula | dark | 1k 0t 0t 3k | 5x5 | bb: Beside the open cluster NGC 6520. | ha: The Milky Way behind and round it glows faintly in Hα.
B92 | | dark | 2k 0t 0t 3k | 12x6 | bb: Against the Small Sagittarius Star Cloud (M24). | ha: The Milky Way behind and round it glows clearly in Hα.
B361 | | dark | 1t 0t 0t 3k | 20x20 | bb: A round dark cloud against the Cygnus Milky Way.
LDN 1495 | | dark | 0k 0k 0k 2k | 60x30 | bb: Part of the Taurus dark clouds: faint dust needs dark skies.
B7 | | dark | 0k 0k 0k 2e | 20x20 | bb: Part of the Taurus dark clouds: faint dust needs dark skies.
B10 | | dark | 0k 0k 0k 2e | 10x10 | bb: Part of the Taurus dark clouds: faint dust needs dark skies.
B22 | | dark | 0k 0k 0k 3k | 120x60 | bb: Part of the Taurus dark clouds: faint dust needs dark skies.
LDN 183 | | dark | 0k 0k 0k 2k | 20x20 | bb: A lone cloud high above the Milky Way, with faint dust round it.
LDN 1228 | | dark | 0k 0k 0k 2k | 30x20
LDN 1155 | LDN 1157|LDN 1148 | dark | 0k 0k 0k 3k | 40x30 | bb: Part of the Cepheus Flare: faint dust needs dark skies and long hours.
LDN 1780 | | dark | 0k 0k 0k 2k | 40x30 | bb: A dust cloud far from the Milky Way, faintly lit red and blue.
LDN 1616 | | dark | 2k 0t 1e 2k | 20x10 | ha: Its rim glows in Hα.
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
M22 | NGC 6656 | gc | 0k 0k 0k 3k | 32x32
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
M107 | NGC 6171 | gc | 2k 0t 0t 3k | 13x13 | ha: No gas of its own: the Milky Way behind it glows clearly in Hα.
M6 | NGC 6405|Butterfly Cluster | oc | 1k 0t 0t 4k | 25x25 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M7 | NGC 6475|Ptolemy Cluster | oc | 1k 0t 0t 4k | 80x80 | bb: Against a rich Milky Way field with dark lanes. | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M11 | NGC 6705|Wild Duck Cluster | oc | 1k 0t 0t 3k | 14x14 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M18 | NGC 6613 | oc | 0t 0t 0t 3k | 9x9 | ha: The Omega Nebula (M17) glows just north of it.
M21 | NGC 6531 | oc | 0t 0t 0t 3k | 13x13 | ha: The Trifid Nebula (M20) is beside it, so a wide frame catches both.
M23 | NGC 6494 | oc | 1k 0t 0t 3k | 27x27 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M24 | IC 4715|Sagittarius Star Cloud|Small Sagittarius Star Cloud | oc | 3k 0t 0t 4e | 90x60 | ha: Faint Hα patches across it. | bb: Dark clouds B92 and B93 and the cluster NGC 6603 in front.
M25 | IC 4725 | oc | 1k 0t 0t 4k | 32x32 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M26 | NGC 6694 | oc | 0k 0k 0k 3k | 15x15
M29 | NGC 6913 | oc | 2k 0t 1t 3k | 7x7 | ha: In the Hα glow of the Cygnus Milky Way round Sadr.
M34 | NGC 1039 | oc | 0k 0k 0k 3k | 35x35
M35 | NGC 2168 | oc | 0k 0k 0k 3k | 28x28 | bb: The older, redder cluster NGC 2158 is beside it.
M36 | NGC 1960 | oc | 1k 0t 0t 3k | 12x12 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M37 | NGC 2099 | oc | 0k 0k 0k 3k | 24x24
M38 | NGC 1912 | oc | 1k 0t 0t 3k | 21x21 | bb: The small cluster NGC 1907 is beside it. | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M39 | NGC 7092 | oc | 1k 0t 0t 4k | 32x32 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
M40 | Winnecke 4 | oc | 0t 0t 0t 2e | 1x1 | bb: A double star, not a cluster; the galaxy NGC 4290 is nearby.
M41 | NGC 2287 | oc | 0k 0k 0k 4k | 38x38
M44 | NGC 2632|Beehive Cluster|Praesepe | oc | 0k 0k 0k 4k | 95x95
M46 | NGC 2437 | oc | 0k 0k 0k 3k | 27x27 | bb: The planetary nebula NGC 2438 sits in front of it.
M47 | NGC 2422 | oc | 0k 0k 0k 4k | 30x30
M48 | NGC 2548 | oc | 0k 0k 0k 3k | 54x54
M50 | NGC 2323 | oc | 0k 0k 0k 3k | 16x16
M52 | NGC 7654 | oc | 1t 0t 0t 3k | 13x13 | bb: The Bubble Nebula is about half a degree away: a wide frame catches both.
M67 | NGC 2682 | oc | 0k 0k 0k 3k | 30x30
M73 | NGC 6994 | oc | 0t 0t 0t 2k | 3x3 | bb: Four stars, not a real cluster.
M93 | NGC 2447 | oc | 0k 0k 0k 3k | 22x22
M103 | NGC 581 | oc | 0k 0k 0k 3k | 6x6
M59 | NGC 4621 | gal | 0e 0t 0t 3k | 5x3
M85 | NGC 4382 | gal | 0e 0t 0t 3k | 7x5
M89 | NGC 4552 | gal | 0e 0t 0t 3k | 5x5 | bb: Faint shells round it in very deep frames.
# ---- Sharpless regions the survey can't read live (11 Dec 2026): compact
# ones of 1-2'. The survey's box dilutes them and its peak picks up star
# residue, so each level sits between the two (at most one above the box
# reading, two for Hα), marked "from type". ----
Sh2-57 |  | hii | 3t 0t 2t 1t | 2x2
Sh2-61 |  | hii | 1t 0t 1t 0t | 2x2
Sh2-83 |  | hii | 3t 1t 1t 1t | 2x2
Sh2-93 |  | hii | 4t 1t 1t 1t | 1x1
Sh2-120 |  | hii | 3t 0t 2t 1t | 1x1
Sh2-121 |  | hii | 3t 1t 2t 1t | 1x1
Sh2-127 |  | hii | 3t 1t 1t 1t | 2x2
Sh2-128 |  | hii | 3t 1t 1t 1t | 1x1
Sh2-138 |  | hii | 3t 1t 2t 1t | 1x1
Sh2-146 |  | hii | 4t 1t 2t 1t | 2x2
Sh2-147 |  | hii | 3t 0t 2t 1t | 2x2
Sh2-148 |  | hii | 4t 1t 2t 1t | 2x2
Sh2-149 |  | hii | 4t 1t 2t 1t | 1x1
Sh2-152 |  | hii | 4t 1t 2t 1t | 2x2
Sh2-156 |  | hii | 4t 2t 2t 1t | 2x2
Sh2-167 |  | hii | 3t 0t 1t 1t | 2x2
Sh2-172 |  | hii | 2t 1t 2t 0t | 1x1
Sh2-175 |  | hii | 3t 0t 2t 1t | 2x2
Sh2-179 | PN BV 2 | pn | 3t 1t 2t 0t | 1x1
Sh2-182 |  | hii | 1t 1t 1t 0t | 2x2
Sh2-186 |  | hii | 1t 0t 1t 0t | 1x1
Sh2-189 | Abell 3|PN A66 3 | pn | 3t 1t 1t 0t | 2x2
Sh2-191 |  | hii | 3t 1t 2t 1t | 2x2
Sh2-192 |  | hii | 3t 1t 2t 1t | 1x1
Sh2-193 |  | hii | 3t 1t 2t 1t | 2x2
Sh2-194 |  | hii | 3t 1t 2t 1t | 2x2
Sh2-208 |  | hii | 2t 0t 1t 0t | 1x1
Sh2-211 |  | hii | 1t 0t 0t 0t | 2x2
Sh2-213 |  | hii | 2t 1t 1t 0t | 1x1
Sh2-215 |  | hii | 3t 1t 1t 1t | 2x2
Sh2-233 |  | hii | 1t 0t 0t 0t | 2x2
Sh2-256 |  | hii | 4t 1t 3t 1t | 1x1
Sh2-258 |  | hii | 2t 0t 1t 0t | 1x1
Sh2-259 |  | hii | 2t 0t 1t 0t | 2x2
Sh2-266 |  | hii | 2t 1t 2t 0t | 1x1
Sh2-270 |  | hii | 3t 1t 2t 1t | 1x1
Sh2-271 |  | hii | 4t 1t 2t 1t | 2x2
Sh2-272 |  | hii | 4t 1t 2t 1t | 1x1
Sh2-285 |  | hii | 3t 1t 2t 1t | 1x1
Sh2-288 |  | hii | 3t 1t 2t 1t | 1x1
Sh2-299 |  | hii | 3t 1t 1t 1t | 1x1
Sh2-71 | PN G035.9-01.1 | pn | 3k 3e 1t 1e | 2x1.5 | tip: Small and complex: a long focal length and HOO.
Sh2-78 | CTSS 3 | pn | 2k 2k 0t 0e | 12x12 | tip: Very faint: about 20 hours of Hα and OIII.
Sh2-52 | Abell 65|PN A66 65 | pn | 1t 2t 0t 0e | 2x2
# ---- Caldwell objects not listed above (11 Dec 2026). Clusters: RGB from the
# NGC 2000.0 magnitude. Galaxies: Hα from the 11HUGS or Herschel Reference
# Survey Hα equivalent width where measured ("known"), else from type. ----
NGC 869 | Double Cluster|NGC 884|h Persei|Chi Persei|Caldwell 14 | oc | 0k 0k 0k 4k | 60x30 | bb: Two clusters side by side, with many red giants among the blue stars.
Melotte 25 | Hyades|Caldwell 41 | oc | 0k 0k 0k 4e | 330x330 | tip: Too big for most rigs: a wide lens or a mosaic.
NGC 2244 | NGC 2239|Caldwell 50 | oc | 4k 3e 3e 3k | 24x24 | ha: The cluster in the middle of the Rosette Nebula: frame the whole nebula.
NGC 1275 | Perseus A|Caldwell 24 | gal | 2t 0t 0t 1t | 2.2x1.7 | ha: Famous red filaments round it, only at long focal lengths and with many hours. | bb: In the Perseus galaxy cluster: many small galaxies in the field.
NGC 4889 | Caldwell 35 | gal | 0e 0t 0t 1t | 3x2 | bb: The brightest galaxy of the Coma Cluster: a field full of small galaxies.
NGC 2867 | Caldwell 90 | pn | 3t 4t 1t 1t | 0.2x0.2 | tip: Tiny: long focal lengths only.
NGC 3195 | Caldwell 109 | pn | 2t 3t 1t 1t | 0.6x0.6 | tip: Small: long focal lengths only.
Coalsack | Caldwell 99 | dark | 0e 0t 0t 4e | 420x300 | bb: Dark against the bright southern Milky Way; the Jewel Box is on its edge. | tip: Wide lens or a mosaic.
NGC 188 | Caldwell 1 | oc | 0k 0k 0k 2k | 14x14
NGC 559 | Caldwell 8 | oc | 1k 0t 0t 2k | 4x4 | ha: No gas of its own: the Milky Way round it glows faintly in Hα.
NGC 663 | Caldwell 10 | oc | 0k 0k 0k 3k | 16x16
NGC 457 | Owl Cluster|ET Cluster|Caldwell 13 | oc | 0k 0k 0k 3k | 13x13
NGC 7243 | Caldwell 16 | oc | 0k 0k 0k 3k | 21x21
NGC 2419 | Intergalactic Wanderer|Caldwell 25 | gc | 0k 0k 0k 2k | 4.1x4.1
NGC 752 | Caldwell 28 | oc | 0k 0k 0k 3k | 50x50
NGC 5005 | Caldwell 29 | gal | 1t 0t 0t 2k | 5.8x2.8
NGC 4559 | Caldwell 36 | gal | 2t 0t 0t 2k | 10.7x4.4
NGC 6885 | Caldwell 37 | oc | 0t 0t 0t 3k | 7x7
NGC 3626 | Caldwell 40 | gal | 1t 0t 0t 2k | 2.7x1.9
NGC 7006 | Caldwell 42 | gc | 0k 0k 0k 2k | 2.8x2.8
NGC 7814 | Little Sombrero|Caldwell 43 | gal | 0t 0t 0t 2k | 5.5x2.3
NGC 5248 | Caldwell 45 | gal | 2k 0t 0t 2k | 6.2x4.5
NGC 6934 | Caldwell 47 | gc | 0k 0k 0k 2k | 5.9x5.9
NGC 2775 | Caldwell 48 | gal | 1t 0t 0t 2k | 4.3x3.3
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
NGC 6193 | Caldwell 82 | oc | 3t 0t 0t 3k | 15x15 | ha: Lights the NGC 6188 nebula right next to it: frame both.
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
NGC 2516 | Caldwell 96 | oc | 0k 0k 0k 4k | 30x30
NGC 3766 | Pearl Cluster|Caldwell 97 | oc | 2k 0t 0t 3k | 12x12 | ha: No gas of its own: the Milky Way round it glows clearly in Hα.
NGC 4609 | Caldwell 98 | oc | 2k 0t 0t 3k | 5x5 | bb: On the edge of the Coalsack. | ha: No gas of its own: the Milky Way round it glows clearly in Hα.
NGC 6744 | Caldwell 101 | gal | 1k 0k 0k 2k | 20x13
IC 2602 | Southern Pleiades|Caldwell 102 | oc | 2k 0t 0t 4k | 50x50 | ha: No gas of its own: the Milky Way round it glows clearly in Hα.
NGC 362 | Caldwell 104 | gc | 0k 0k 0k 3k | 12.9x12.9
NGC 4833 | Caldwell 105 | gc | 1k 0t 0t 3k | 13.5x13.5 | ha: No gas of its own: the Milky Way behind it glows faintly in Hα.
NGC 104 | 47 Tucanae|Caldwell 106 | gc | 0k 0k 0k 4k | 30.9x30.9 | bb: The Small Magellanic Cloud is 2.5° away.
NGC 6101 | Caldwell 107 | gc | 0k 0k 0k 2k | 10.7x10.7
NGC 4372 | Caldwell 108 | gc | 1k 0t 0t 3k | 18.6x18.6 | ha: No gas of its own: the Milky Way behind it glows faintly in Hα.
"""

LEVEL = re.compile(r"^([0-4-])([ketu])$")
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
        if size:
            a, b = size.lower().split("x")
            entry["s"] = [float(a), float(b)]
        for note in notes:
            key, _, text = note.partition(":")
            if key.strip() not in {"ha", "o3", "s2", "bb", "tip"} or not text.strip():
                raise SystemExit(f"{name}: bad note {note!r}")
            entry.setdefault("t", {})[key.strip()] = text.strip()
        out.append(entry)
    return out


def main():
    items = parse()
    path = pathlib.Path(__file__).resolve().parent.parent / "data" / "gases.json"
    path.write_text(json.dumps({
        "about": "What popular targets glow in, checked by hand (tools/build_gases.py).",
        "format": "n name, a other names, k kind, g [[level 0-4 or null, k known | e estimated | t from type | u not known] x Hα, OIII, SII, broadband], s size arcmin, t notes",
        "objects": items,
    }, ensure_ascii=False, separators=(",", ":")) + "\n")
    known = sum(1 for e in items for lv, s in e["g"] if s == "k")
    print(f"{len(items)} objects, {known} of {len(items) * 4} levels known -> {path} ({path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
