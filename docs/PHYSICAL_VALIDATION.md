# Physical validation record

## Evidence by measurement

The repository cites the GLK80 and HNP81 instruction sheets for kit contents and layout diagrams. Those diagrams are the basis of the model in [standards.ts](../src/core/standards.ts). The sheets have not been independently checked during this implementation.

| Parameter | Current model | Evidence and confidence |
| --- | --- | --- |
| Standard curve | 60° | Inferred from three pieces per half-circle in kit diagrams. Check the particular generation of track. |
| S1 straight | 210 mm | Estimate. Measure connector pitch on several joined pieces. |
| C radius | 200 mm | Estimate. Measure the centerline diameter across six curves and divide by two. |
| Lane spacing | 70 mm | Estimate. Measure center to center after an offset switch. |
| Track width | 46 mm | Estimate. Measure the widest part of the bed away from the joint. |
| One support level | 65 mm | Estimate. Measure rail to rail at a supported joint relative to an adjacent ground track. |
| Joint play | 12 mm, 4° | Software thresholds. No physical tolerance test recorded. |
| Headroom | 2 levels | Inferred from the bridge layout. Verify with the tallest engine or car and the actual deck thickness. |

A package size, train length, connector protrusion or complete set footprint cannot establish an individual piece's pitch. Check that the model number, connector family and track generation match before reusing measurements.

## Comparison procedure

Use the gallery's First circle and Short oval at the same calibration. The current nominal outside dimensions are 446 × 446 mm and 656 × 446 mm respectively. The short oval adds a single straight on each side. The difference between long axes therefore gives one straight pitch. Measure both axes through the center of each assembly, then repeat after rebuilding. Note loose joints or forced connections.

For a raised layout, export the plan, record the exact support stacks, and measure clearance under each crossing. Record the maximum vehicle height and whether a test train completes a full lap in each allowed direction without touching a support. Keep the evidence with the layout, date, part codes, instrument resolution and measured range. Compare predictions with observations before changing a default. Never use package dimensions as a substitute for a completed build.

No physical trial has been recorded yet.

## Online references checked

[Chris Petersen’s TrackMaster OpenSCAD constants](https://github.com/dotscad/trains/blob/c2f0f60ef40d9b0d483d6f48f475449a4f3f2dba/tracklib.scad#L35-L40) specify 40 mm track width, 12 mm track height, 8.4 mm well height, 3.8 mm plug radius and 4.75 mm plug neck length. The [associated 2014 adapter](https://github.com/dotscad/trains/blob/c2f0f60ef40d9b0d483d6f48f475449a4f3f2dba/track-adapters/trackmaster-to-wood.scad#L26-L41) uses separate male and female connectors. Confidence that these dimensions apply to GLK80 or HNP81 is low. This is third-party adapter geometry. Its height describes the track profile. Support rise is a separate measurement. Its user-selectable length is the adapter length. Neither establishes the S1 pitch, C radius or support height.
