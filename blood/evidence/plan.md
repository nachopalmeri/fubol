# Local product boundary

Base 73929a6. Browser first, no provider network. The family entry stays on port 3001. Use a Blood module with no imports in Node and in the browser. Keep the original distribution and tests intact. The compiler's ffi guide documents WASM exports, scratch allocation and single-thread execution. The native UI guide covers windows and GPU drawing. Moving the family URL into an executable would require a separate install and media stack.

## Screen direction

| Surface | Layout |
| --- | --- |
| Home | [Fubol / navigation / search] then [match + stadium] then [continue / films] |
| Watch | [wide video and captions] over [progress and controls] alongside [sync / copies] |
| Phone | [video] over [buttons] over [settings] |

Ink #101822, slate #20364a, paper #fff8ee, sky #9ddbed, amber #ffbc67. Use Bahnschrift or system sans for game information and Georgia italic for film titles. Left-align titles and keep the controls below the moving image. Use oversized club insignia and original illustrated scenery instead of a generic metrics dashboard.

## Compiler spike

Blood 0.0.25 (store #e480e909), local Ubuntu Clang and LLD 21.1.8. The VM test passed and Node returned 700 from fubol_time(1200, 500). No imports. A manifest with package-level common was rejected. Put the Link inside Ffi. The compiler also rejected the qualified entry fubol.time in this package. Pass time by its short name.
