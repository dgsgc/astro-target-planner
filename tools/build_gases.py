#!/usr/bin/env python3
"""Builds data/gases.json: what the popular targets glow in, for the target window.

One line per target, checked by hand against published spectra and the many
well-known narrowband and colour pictures of each. Levels are 0 to 4, for an
amateur rig over a few hours:

    4  very bright: the main signal        2  clear, but needs more time
    3  bright                              1  faint: long hours, or only in parts
    0  none worth shooting

Each level has a letter: k = known (agreed by the sources), t = from type
(what this kind of object nearly always shows; not checked for this one),
u = not known (the digit is then "-"). Broadband (bb) is how it looks in
L or RGB without a narrowband filter.

Notes are optional: "ha:", "o3:", "s2:", "bb:" for a gas, "tip:" for the
filter advice, separated by " | ". A size (arcminutes, "major x minor") is
given only where the general catalogues get it wrong for imaging, and a kind
only where they get the type wrong.

Levels are how bright the gas is, not how much it stands out in a picture: a
faint shell that looks striking after 30 hours is still "clear" or "faint".
They're on the same scale as the narrowband survey's measurements (see
tools/check_gases.py), which fill in anything marked "u" here.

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
# mix (emission + reflection), gal (galaxy), dark.
#
# name | other names | kind | Hα OIII SII BB | size | notes
TABLE = r"""
# ---- Orion, Taurus, Auriga, Monoceros, Gemini ----
M42 | NGC 1976|Orion Nebula|Sh2-281 | hii | 4k 3k 2k 4k | 85x60 | o3: Bright round the Trapezium, from its hot O stars. | s2: Along the outer edges and the dark bay. | tip: Bright core: needs short frames as well as long ones (HDR).
M43 | NGC 1982|De Mairan's Nebula | hii | 4k 1k 2k 3k | 20x15 | o3: Weak: lit by one cooler star.
NGC 1977 | Running Man Nebula|Sh2-279 | mix | 3k -u -u 4k | 20x10 | ha: Its HII region (Sh2-279) glows strongly behind the blue. | bb: Blue reflection: broadband shows it best.
M78 | NGC 2068 | rn | 1k 0k 0k 4k | 8x6 | bb: Blue reflection with dark dust; Barnard's Loop nearby is Hα.
IC 434 | Horsehead Nebula|Barnard 33 | hii | 4k 1k 2k 2k | 60x10 | ha: The glowing curtain behind the Horsehead. | o3: Faint and patchy. | tip: Hα + RGB is the classic; SHO works but OIII adds little.
NGC 2024 | Flame Nebula|Sh2-277 | mix | 3k 1k -u 3k | 30x30 | bb: Orange-yellow in RGB, with dust lanes.
Sh2-276 | Barnard's Loop | hii | 3k 1k 1k 1k | 600x200 | o3: Very faint. | tip: Wide field Hα, or Hα blended into RGB.
Sh2-264 | Lambda Orionis Ring|Angelfish Nebula | hii | 3k 1k 1k 0k | 300x300 | o3: Some in the middle, round Lambda Orionis.
NGC 1499 | California Nebula|Sh2-220 | hii | 4k 1k 2k 1k | 160x40 | o3: Faint: lit by one cooler O star (Xi Persei). | tip: Hα or HSS (Hα, SII); OIII only with long hours.
IC 405 | Flaming Star Nebula|Sh2-229|Caldwell 31 | mix | 4k 1k 2k 3k | 50x30 | bb: Blue reflection round AE Aurigae, red Hα beyond.
IC 410 | Tadpoles|Sh2-236 | hii | 4k 3k 3k 1k | 40x30 | o3: Strong round the Tadpoles. | tip: A favourite SHO target.
IC 417 | Spider Nebula|Sh2-234 | hii | 4k 1k 2k 1k | 13x10
NGC 1931 | Fly Nebula|Sh2-237 | mix | 3k 1k -u 2k | 4x4
Sh2-235 | | hii | 3k 1t 2t 0k | 40x30
IC 443 | Jellyfish Nebula|Sh2-248 | snr | 4k 2k 3k 1k | 50x40 | o3: Some along the bright rim. | s2: Strong, as in every supernova remnant.
Sh2-240 | Simeis 147|Spaghetti Nebula | snr | 3k 1k 3k 0k | 200x180 | o3: Very faint. | tip: Hα and SII; a big mosaic.
NGC 2237 | Rosette Nebula|Sh2-275|Caldwell 49 | hii | 4k 3k 3k 2k | 80x60 | o3: Strong in the middle, from the cluster's O stars. | tip: SHO or HOO: all three show well.
NGC 2174 | Monkey Head Nebula|Sh2-252 | hii | 4k 2k 3k 1k | 40x30
NGC 2264 | Cone Nebula|Christmas Tree Cluster|Fox Fur Nebula|Sh2-273 | mix | 4k 1k 2k 3k | 60x40 | bb: Blue reflection near the cluster, and dust. | o3: Faint.
IC 2177 | Seagull Nebula|Sh2-292|Sh2-296 | hii | 4k 1k 2k 2k | 120x40
Sh2-308 | Dolphin Head Nebula | wr | 1k 4k 0k 0k | 40x40 | ha: Little. | o3: The whole bubble, blown by the Wolf-Rayet star WR 6. | tip: OIII (with a little Hα): a natural HOO target.
NGC 2359 | Thor's Helmet|Sh2-298 | wr | 4k 4k 2k 1k | 16x8 | o3: As bright as Hα: blue-green helmet. | tip: HOO is the classic.
Sh2-261 | Lower's Nebula | hii | 3k 1k 2k 0k | 40x30
Sh2-274 | Medusa Nebula|Abell 21|PN A66 21 | pn | 3k 3k 1k 0k | 12x10
NGC 2392 | Eskimo Nebula|Caldwell 39 | pn | 2k 4k 0k 2k | 1x1
Sh2-284 | | hii | 3k 1t 2t 0k | 50x50
Sh2-301 | | hii | 3k 2t 2t 0k | 10x10
Sh2-302 | | hii | 3t 1t 1t 0k | 15x15
NGC 2467 | Skull and Crossbones Nebula|Sh2-311 | hii | 4k 3k 2k 1k | 16x16
NGC 2440 | | pn | 3k 4k 2k 1k | 1x1

# ---- Cassiopeia, Perseus, Cepheus ----
IC 1805 | Heart Nebula|Sh2-190 | hii | 4k 3k 2k 1k | 150x150 | o3: Good in the middle, round the cluster Melotte 15. | tip: SHO or HOO.
IC 1795 | Fishhead Nebula | hii | 4k 2k 3k 1k | 30x20
IC 1848 | Soul Nebula|Sh2-199 | hii | 4k 2k 2k 1k | 150x75 | o3: Some, round its two clusters.
NGC 281 | Pacman Nebula|Sh2-184 | hii | 4k 2k 2k 1k | 35x30
NGC 7635 | Bubble Nebula|Sh2-162|Caldwell 11 | hii | 4k 3k 2k 1k | 15x8 | o3: The bubble itself. | tip: SHO or HOO; the bubble is small, the cloud round it is large.
Sh2-157 | Lobster Claw Nebula | hii | 4k 1t 2k 1k | 60x50
NGC 7538 | Sh2-158 | hii | 4k 1t 2t 1k | 9x9
NGC 7822 | Sh2-171|Cederblad 214 | hii | 4k 2k 3k 1k | 100x60 | o3: Some, round the middle and the dark pillars. | tip: SHO: the pillars stand out in SII.
NGC 7380 | Wizard Nebula|Sh2-142 | hii | 4k 2k 3k 1k | 25x20
Sh2-155 | Cave Nebula|Caldwell 9 | mix | 3k 1k 2k 2k | 50x30 | bb: Dust and a blue reflection edge.
IC 1396 | Elephant's Trunk Nebula|Sh2-131 | hii | 4k 2k 3k 1k | 170x140 | o3: Across the middle, from the O star HD 206267. | tip: SHO is the classic; a big mosaic for the whole ring.
Sh2-132 | Lion Nebula | hii | 3k 2t 2t 0k | 90x60 | o3: Two Wolf-Rayet stars light it: likely some.
Sh2-129 | Flying Bat Nebula|Ou 4|Squid Nebula | hii | 3k 1k 2k 0k | 140x120 | o3: Only the Squid (Ou 4) inside it: very faint, 20 hours or more. | tip: Hα and SII for the Bat; long OIII for the Squid.
Sh2-136 | Ghost Nebula|vdB 141 | rn | 0k 0k 0k 2k | 15x15 | bb: Faint brown dust with a little reflection.
IC 59 | Gamma Cassiopeiae Nebula|Sh2-185|IC 63 | mix | 3k 0k 1k 3k | 60x40 | ha: Red in IC 63. | bb: Blue reflection in IC 59.
Sh2-188 | Dolphin's Tail | pn | 3k 2k 1t 0k | 10x8
Sh2-174 | | pn | 2k 3k 0t 0k | 10x10
NGC 7023 | Iris Nebula|Caldwell 4 | rn | 0k 0k 0k 4k | 18x18 | bb: Blue reflection in a field of brown dust.
IC 5146 | Cocoon Nebula|Sh2-125|Caldwell 19 | mix | 3k 0k -u 3k | 12x12 | tip: RGB with some Hα; the dark lane Barnard 168 runs from it.
NGC 7129 | | rn | 1k 0k 0k 3k | 8x8
Sh2-173 | | hii | 3k 1t 1t 0k | 30x30
Sh2-170 | | hii | 3k 1t 1t 0k | 15x15
Sh2-202 | | hii | 3k 1t 1t 0k | 120x30
Sh2-216 | | pn | 2k 1k 0t 0k | 100x100 | o3: Very faint; one of the largest planetaries in the sky.
NGC 1491 | Fossil Footprint Nebula|Sh2-206 | hii | 4k 2t 2t 1k | 25x25
NGC 1333 | | rn | 1k 0k 0k 3k | 10x10 | ha: Tiny red jets (Herbig-Haro objects).
IC 348 | | rn | 0k 0k 0k 3k | 10x10
M76 | NGC 650|Little Dumbbell | pn | 3k 3k 1k 1k | 3x2
NGC 1514 | Crystal Ball Nebula | pn | 2k 3k 1t 1k | 2x2
NGC 40 | Bow-Tie Nebula|Caldwell 2 | pn | 3k 1k 1k 2k | 1x1 | o3: Weak: its central star is cool for a planetary.
NGC 6543 | Cat's Eye Nebula|Caldwell 6 | pn | 2k 4k 1k 2k | 1x1 | o3: The bright core; a very faint outer halo needs long hours.
NGC 7139 | | pn | 2t 3t 0t 0k | 1x1
NGC 1501 | | pn | 2k 4k 0t 1k | 1x1
Sh2-224 | | snr | 2t 1t 2t 0k | 50x50
CTB 1 | Medulla Nebula|Abell 85|PN A66 85 | snr | 2k 2k 2k 0k | 40x35 | o3: The shell stands out, but it's faint. | tip: Long OIII and Hα.
HFG1 | PN HFG 1|PK 136+05.1 | pn | 2k 2k 1t 0k | 20x20

# ---- Cygnus, Lyra, Vulpecula, Lacerta, Cepheus border ----
NGC 7000 | North America Nebula|Sh2-117|Caldwell 20 | hii | 4k 2k 2k 2k | 120x100 | o3: Some, mostly round the Cygnus Wall. | s2: Clear along the Wall and the dark edges. | tip: SHO: all three show along the Wall.
IC 5070 | Pelican Nebula | hii | 4k 2k 3k 1k | 60x50 | s2: Strong along the Pelican's bright front.
NGC 6960 | Veil Nebula|NGC 6992|NGC 6995|NGC 6979|Pickering's Triangle|Sh2-103|Cygnus Loop | snr | 4k 4k 3k 1k | 210x160 | o3: As bright as Hα, often just outside it. | s2: Strong, as in every supernova remnant. | tip: HOO or SHO; dual-band for colour cameras.
NGC 6888 | Crescent Nebula|Sh2-105|Caldwell 27 | wr | 4k 3k 2k 1k | 18x13 | o3: A shell just outside the Hα: give it plenty of time.
IC 1318 | Sadr Region|Butterfly Nebula|Sh2-108 | hii | 4k 1k 3k 0k | 240x180 | o3: Faint, in patches.
Sh2-101 | Tulip Nebula | hii | 4k 2k 2k 1k | 16x9 | o3: Some, with the blue arc of the Cygnus X-1 shock nearby.
NGC 6914 | | mix | 3k 0k 1k 3k | 10x10 | bb: Blue reflection among red Hα.
Sh2-112 | | hii | 3k 1t 2t 0k | 15x15
Sh2-115 | | hii | 3k 1t 2t 0k | 40x30
Sh2-119 | | hii | 3k 1t 2t 0k | 60x60
Sh2-106 | Celestial Snow Angel | hii | 3k 1t 1t 1k | 3x1
Sh2-86 | NGC 6820 | hii | 3k 1t 2t 0k | 40x30
Sh2-88 | | hii | 3t 1t 1t 0k | 18x6
NGC 7026 | | pn | 2t 3t 1t 0k | 1x1
NGC 6826 | Blinking Planetary|Caldwell 15 | pn | 1k 4k 0k 2k | 1x1
M57 | NGC 6720|Ring Nebula | pn | 3k 4k 1k 2k | 4x3 | ha: The red outer ring, and very faint loops beyond. | o3: The blue-green inside. | tip: HOO; the faint outer halo needs long Hα.
M27 | NGC 6853|Dumbbell Nebula | pn | 3k 4k 1k 2k | 8x6 | ha: The bright wings, and a faint outer halo. | o3: The apple-core shape.
NGC 6781 | | pn | 3k 3k 1t 1k | 2x2
NGC 7008 | Fetus Nebula | pn | 2k 3k 1t 1k | 2x1
NGC 7048 | | pn | 2t 3t 1t 0k | 1x1
NGC 7662 | Blue Snowball|Caldwell 22 | pn | 1k 4k 0k 2k | 1x1
M1 | NGC 1952|Crab Nebula | snr | 4k 3k 3k 2k | 7x5 | bb: A blue glow of its own (synchrotron light) under the filaments. | tip: SHO for the filaments, RGB for the blue glow.
NGC 6857 | Sh2-100 | hii | 3t 1t 1t 0k | 5x5
Sh2-104 | | hii | 3k 1t 2t 0k | 7x7
NGC 6842 | | pn | 2t 3t 0t 0k | 1x1
G65.3+5.7 | SNR G065.3+05.7 | snr | 1k 2k 1t 0k | 270x200 | tip: Faint and huge: long OIII and Hα, wide field.

# ---- Sagittarius, Scorpius, Serpens, Ophiuchus, Scutum, Aquila ----
M8 | NGC 6523|Lagoon Nebula|Sh2-25 | hii | 4k 2k 2k 3k | 90x40 | o3: Bright in the middle, round the Hourglass.
M20 | NGC 6514|Trifid Nebula|Sh2-30 | mix | 3k 2k 1k 3k | 28x28 | bb: The blue reflection half is broadband only.
M16 | NGC 6611|Eagle Nebula|Sh2-49|IC 4703 | hii | 4k 2k 3k 2k | 35x28 | s2: The Pillars of Creation stand out in SII. | tip: SHO is the classic.
M17 | NGC 6618|Omega Nebula|Swan Nebula|Sh2-45 | hii | 4k 3k 2k 3k | 46x37
Sh2-54 | | hii | 3k 1t 1t 0k | 140x60
NGC 6559 | | mix | 3k 1t 1t 2k | 15x10
IC 4604 | Rho Ophiuchi Nebula | rn | 0k 0k 0k 4k | 60x25 | bb: Blue, yellow and dark dust round Antares and Rho Oph. | tip: RGB; Sh2-9 round Sigma Sco nearby adds red Hα.
Sh2-27 | Zeta Ophiuchi Nebula | hii | 3k 0k 1k 0k | 600x600 | o3: None to speak of. | tip: Hα, very wide field.
Sh2-9 | | hii | 3k 0t 1t 1k | 90x90
IC 4592 | Blue Horsehead Nebula | rn | 0k 0k 0k 3k | 150x90
NGC 6334 | Cat's Paw Nebula|Sh2-8 | hii | 4k 2k 3k 1k | 35x20
NGC 6357 | Lobster Nebula|War and Peace Nebula|Sh2-11 | hii | 4k 3k 3k 1k | 50x40
IC 4628 | Prawn Nebula | hii | 4k 2k 3k 1k | 90x60
NGC 6302 | Bug Nebula|Butterfly Nebula|Caldwell 69 | pn | 4k 3k 3k 1k | 2x1
NGC 6188 | Rim Nebula|Fighting Dragons of Ara | hii | 4k 2k 3k 1k | 60x40
NGC 6164 | Dragon's Egg | wr | 3k 3k 2t 0k | 6x4
Sh2-68 | | pn | 2t 3k 0t 0k | 7x7
NGC 6781 | | pn | 3k 3k 1t 1k | 2x2
NGC 6751 | Glowing Eye Nebula | pn | 3k 2k 1t 1k | 1x1
NGC 7009 | Saturn Nebula|Caldwell 55 | pn | 1k 4k 0k 2k | 1x1
NGC 7293 | Helix Nebula|Caldwell 63 | pn | 4k 4k 1k 1k | 25x25 | ha: The red outer ring. | o3: The blue-green middle. | tip: HOO; low in UK skies.
NGC 6726 | Corona Australis Nebula|NGC 6727|NGC 6729 | rn | 1k 0k 0k 4k | 60x40

# ---- Southern sky ----
NGC 3372 | Carina Nebula|Eta Carinae Nebula|Caldwell 92 | hii | 4k 4k 3k 3k | 120x120 | tip: Everything works: SHO, HOO and RGB.
NGC 3324 | Gabriela Mistral Nebula | hii | 4k 2k 2k 2k | 16x14
IC 2944 | Running Chicken Nebula|Lambda Centauri Nebula | hii | 4k 2k 2k 1k | 75x45
NGC 3576 | Statue of Liberty Nebula|NGC 3579|NGC 3581 | hii | 4k 3k 2k 2k | 20x15
NGC 3603 | | hii | 4k 3k 2k 2k | 12x12
NGC 2070 | Tarantula Nebula|30 Doradus|Caldwell 103 | hii | 4k 4k 3k 3k | 40x25
NGC 2736 | Pencil Nebula | snr | 3k 3k 2k 0k | 30x7 | tip: Part of the Vela remnant.
Vela SNR | Vela Supernova Remnant | snr | 3k 3k 2k 0k | 480x480 | tip: Very wide field: HOO with long OIII.
Gum Nebula | Gum 12 | hii | 3k 1k 1k 0k | 2400x2400 | tip: Wide field Hα.
RCW 86 | | snr | 2k 2k 2k 0k | 40x40
RCW 58 | | wr | 3k 2k 1t 0k | 9x6
NGC 5189 | Spiral Planetary | pn | 3k 4k 2k 1k | 2x1
NGC 3132 | Eight-Burst Nebula|Southern Ring | pn | 2k 4k 1k 2k | 1x1
NGC 2818 | | pn | 2k 4k 2k 1k | 2x1
NGC 3242 | Ghost of Jupiter|Caldwell 59 | pn | 1k 4k 0k 2k | 1x1
NGC 246 | Skull Nebula|Caldwell 56 | pn | 2k 4k 0k 1k | 4x4
NGC 3918 | Blue Planetary | pn | 1k 4k 0k 2k | 1x1

# ---- Planetary nebulae that are OIII bubbles ----
Abell 39 | PN A66 39|PK 047+42.1 | pn | 1k 2k 0k 0k | 3x3 | o3: A thin round shell, almost only OIII.
Abell 7 | PN A66 7 | pn | 1k 2k 1t 0k | 13x13
Jones-Emberson 1 | PN JnEr 1|PK 164+31.1 | pn | 2k 3k 0t 0k | 7x7
NGC 2346 | | pn | 2k 3k 1t 1k | 1x1
IC 1295 | | pn | 2t 3t 0t 0k | 2x2
NGC 6210 | | pn | 1k 4k 0t 1k | 1x1

# ---- Galaxies with notable Hα (all galaxies are broadband first) ----
M31 | NGC 224|Andromeda Galaxy | gal | 1k 0k 0k 4k | 190x60 | ha: Pink knots of star birth along the arms. | o3: None in the galaxy; a very faint arc beside it needs dozens of hours. | tip: LRGB; add Hα for the knots.
M33 | NGC 598|Triangulum Galaxy | gal | 2k 1k 1k 4k | 70x40 | ha: Many bright knots. | o3: NGC 604, its giant star-forming region, shows OIII.
M101 | NGC 5457|Pinwheel Galaxy | gal | 1k 0k 0k 4k | 29x27 | ha: Bright knots in the arms.
M51 | NGC 5194|Whirlpool Galaxy | gal | 1k 0k 0k 4k | 11x8
M81 | NGC 3031|Bode's Galaxy | gal | 1k 0k 0k 4k | 27x14
M82 | NGC 3034|Cigar Galaxy | gal | 3k 1k 1k 4k | 11x5 | ha: Red plumes blown out of the middle by star birth: well worth Hα.
NGC 253 | Sculptor Galaxy|Caldwell 65 | gal | 1k 0k 0k 4k | 27x7
M83 | NGC 5236|Southern Pinwheel | gal | 2k 0k 0k 4k | 13x12
NGC 6946 | Fireworks Galaxy|Caldwell 12 | gal | 2k 0k 0k 3k | 11x10
IC 342 | Caldwell 5 | gal | 1k 0k 0k 3k | 21x21
M106 | NGC 4258 | gal | 2k 0k 0k 4k | 19x8 | ha: Two odd red arms from its active core.
NGC 2403 | Caldwell 7 | gal | 1k 0k 0k 4k | 22x12
M63 | NGC 5055|Sunflower Galaxy | gal | 1t 0k 0k 4k | 13x7
NGC 4631 | Whale Galaxy|Caldwell 32 | gal | 1t 0k 0k 4k | 15x3
NGC 891 | Caldwell 23 | gal | 0k 0k 0k 4k | 14x3
M64 | NGC 4826|Black Eye Galaxy | gal | 0t 0k 0k 4k | 10x5

# ---- Reflection and dark ----
M45 | Pleiades|Melotte 22 | rn | 0k 0k 0k 4k | 120x120 | bb: Blue starlight on dust, and faint dust all round. | tip: LRGB or RGB only: narrowband shows the stars and nothing else.
IC 2118 | Witch Head Nebula | rn | 0k 0k 0k 3k | 180x60
vdB 152 | Ced 201 | rn | 0k 0k 0k 3k | 5x5
NGC 1999 | | rn | 1k 0k 0k 3k | 2x2
NGC 1435 | Merope Nebula | rn | 0k 0k 0k 4k | 30x30
IC 2169 | | rn | 0t 0k 0k 3k | 20x20
"""

LEVEL = re.compile(r"^([0-4-])([ktu])$")
KINDS = {"hii", "pn", "snr", "wr", "rn", "mix", "gal", "dark", "gc"}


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
        "format": "n name, a other names, k kind, g [[level 0-4 or null, k known | t from type | u not known] x Hα, OIII, SII, broadband], s size arcmin, t notes",
        "objects": items,
    }, ensure_ascii=False, separators=(",", ":")) + "\n")
    known = sum(1 for e in items for lv, s in e["g"] if s == "k")
    print(f"{len(items)} objects, {known} of {len(items) * 4} levels known -> {path} ({path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
