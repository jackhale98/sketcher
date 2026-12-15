# Notices

`FirmwarePen.java` calls Supernote's undocumented pen-write interface (`View.getPWInterFace()`,
`android.view.EinkPWInterface`). The approach and the method names were learned from:

- **AnimInk** (`SupernotePenEngine.java`), https://github.com/YoramDevGH/AnimInk, MIT License,
  Copyright (c) 2026 AnimInk contributors.
- **MonoPaint** (`NativePen.java`, adapted from AnimInk), https://github.com/mpdairy/monopaint,
  MIT License, Copyright (c) 2026 mpdairy.

No code from either project is copied here; both are MIT licensed:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software
> and associated documentation files (the "Software"), to deal in the Software without
> restriction, including without limitation the rights to use, copy, modify, merge, publish,
> distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
> Software is furnished to do so, subject to the following conditions: The above copyright notice
> and this permission notice shall be included in all copies or substantial portions of the
> Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.

The firmware handwriting service route (KOReader's pencil plugin, plateaukao's supernote_draw)
is not used: its reference sources are AGPL-3.
