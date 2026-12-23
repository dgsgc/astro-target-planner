# Data files

The planner's code is under the MIT licence (see [LICENSE](../LICENSE)). The data files here come partly from
other people's catalogues, which keep their own terms. Each file is made by a script in `tools/`; run it again only
to refresh the file.

| File | What it is | Source | Licence |
|---|---|---|---|
| `nebulae.json` | Sharpless, LBN, LDN, Barnard and van den Bergh catalogues, J2000 | VizieR (CDS): Sharpless 1959 (VII/20), Lynds 1965 (VII/9), Lynds 1962 (VII/7A), Barnard 1927 (VII/220A), van den Bergh 1966 (VII/21); `tools/build_catalogues.py` | Published astronomical catalogues, used with acknowledgement of VizieR and the CDS |
| `sizes.json` | Object sizes and angles for Fit to object and the outlines | [OpenNGC](https://github.com/mattiaverga/OpenNGC) by Mattia Verga; `tools/build_sizes.py` | **CC BY-SA 4.0**, as OpenNGC. If you reuse this file, keep that licence and credit OpenNGC |
| `names.json` | Common names of popular targets (Soul Nebula, Pacman…) with their positions | The project's own list; positions looked up with the CDS Sesame service; `tools/build_names.py` | MIT, with acknowledgement of the CDS for the positions |
| `gases.json` | What about 160 popular targets glow in (Hα, OIII, SII), with corrected sizes | The project's own readings, checked by hand against published spectra and pictures; `tools/build_gases.py` | MIT |
| `suggest.json` | About 2,500 targets for Suggest a target: position, size, kind, glow in Hα/OIII/SII/broadband and how familiar it is | Built by `tools/build_suggest.py` from `gases.json`, [OpenNGC](https://github.com/mattiaverga/OpenNGC) by Mattia Verga (galaxies, clusters, surface brightness), the VizieR catalogues above (Sharpless and Lynds brightness classes, Lynds opacity) and positions from CDS Sesame | **CC BY-SA 4.0**, as OpenNGC. If you reuse this file, keep that licence and credit OpenNGC and the CDS |
| `skyglow.json` | A rough guess at how dark the sky is anywhere (city, suburban, rural, dark site) for the Your sky question in Suggest a target | NASA Earth Observatory, Black Marble 2016 night lights (0.1° greyscale GeoTIFF), blurred to allow for skyglow; `tools/build_skyglow.py` | NASA imagery, not copyrighted; credit NASA Earth Observatory |
| `hotstars.json` | O, Wolf-Rayet and B0 stars that light emission nebulae | NASA HEASARC's copies of the Galactic O Stars catalogue (Maíz Apellániz et al. 2004), the VIIth Wolf-Rayet catalogue (van der Hucht 2001), Garmany et al. 1982 and Reed's Galactic OB stars (2003); `tools/build_hotstars.py` | Public data from HEASARC, used with acknowledgement of the catalogues |
| `zones.json` | Time zone names and the position of each zone's main city | The IANA time zone database's `zone.tab`; `tools/build_zones.py` | Public domain |

Sky images, the narrowband and dust surveys, PGC and SDSS galaxies and SIMBAD facts aren't stored here: the planner
reads them from their services as it runs. Their sources are listed under Credits in the [README](../README.md#credits).
