"""
Zero-dependency pure-Python PDF 1.4 generator for Archana AI Hackathon Pitch Deck.
Produces crisp, text-selectable slides (under 50 KB, well below the 10 MB limit)
covering every required Scaler x Wispr Flow rubric section.
"""

from pathlib import Path


SLIDES = [
    {
        "title": "ARCHANA AI - Voice Receptionist for Bharat",
        "subtitle": "Scaler x Wispr Flow: Build for Bharat Hackathon Submission",
        "bullets": [
            "TAGLINE: Voice is the only interface - no app, no menus, no forms.",
            "GITHUB REPO: https://github.com/Akash1070/Archana-AI (MIT License, Docker 1-Command)",
            "LIVE DEMO: https://akash1070.github.io/Archana-AI/ (Zero-Key Browser + Server Runtime)",
            "SEEDED DEMO: Patel Cooling Services (AC Repair, Ahmedabad - Manjalpur, Alkapuri, Gotri).",
            "WHAT ARCHANA DOES: Answers calls in Gujarati, auto-switches to Hindi, Hinglish, or English,",
            "verifies slots, and alerts the owner on WhatsApp (wa.me + webhook), Telegram, and Email.",
            "OWNER VOICE MODE: Owners update working hours, holidays, or services simply by speaking.",
        ],
    },
    {
        "title": "1. PROBLEM & SOLUTION",
        "subtitle": "Why India's 60M+ Micro-Services Run on Missed Phone Calls",
        "bullets": [
            "THE PROBLEM (CALLERS & OWNERS):",
            "  - Plumbers, electricians, AC technicians, mechanics, and salon owners work with their hands.",
            "  - When they cannot pick up, callers hang up and dial the next listing immediately.",
            "  - Existing CRM/booking software fails because small owners do not type into forms or apps.",
            "",
            "HOW ARCHANA SOLVES IT:",
            "  - Picks up every call in <1.5s in warm, respectful Gujarati ('tame') or Hindi ('aap').",
            "  - Extracts Name, Phone, Problem, Area, Day, and Time from messy mixed-language speech.",
            "  - Fuzzy-matches regional spellings (Manjalpoor -> Manjalpur; <80% spells back to confirm).",
            "  - Checks live working hours & conflicts; offers 2 nearest open slots or priority callback.",
            "  - Dispatches instant WhatsApp, Telegram, and Email alerts with full transcript & tags.",
        ],
    },
    {
        "title": "2. WHO IT IS FOR & MARKET SIZE",
        "subtitle": "Starting in Gujarat (Hindi + Gujarati), Scaling Across Bharat",
        "bullets": [
            "PRIMARY USERS - OWNER-OPERATORS:",
            "  - India has 60+ million MSMEs; millions of local home-service providers run solely on phone calls.",
            "  - Even reaching 0.1% (1 in 1,000) represents 60,000+ small businesses.",
            "  - Starting wedge: AC/appliance repair, plumbers & electricians in Gujarat (Ahmedabad/Vadodara).",
            "",
            "SECONDARY USERS - EVERYDAY HOUSEHOLDS:",
            "  - Callers speaking Hindi, Gujarati, or mixed Hinglish/Gujlish with English words ('AC', 'tomorrow').",
            "  - No app download, no IVR 'Press 1 for Hindi' menus - just natural conversation.",
            "",
            "8-WEEK PILOT TARGETS (20 BUSINESSES):",
            "  - 90% of unanswered owner calls handled by Archana; 70% converted to complete lead/booking.",
            "  - >= 15% monthly job growth per business; >= 80% owner retention at Week 8.",
        ],
    },
    {
        "title": "3. ARCHITECTURE, DEPENDENCIES & FALLBACK PLAN",
        "subtitle": "What Archana Depends On & How We Survive Cost Spikes or Outages",
        "bullets": [
            "VOICE & AI DEPENDENCIES:",
            "  1. Wispr Flow Voice Interface API (WebSocket 16kHz PCM): Streaming STT + Dictionary Context",
            "     (seeded with business areas & services for high accuracy on local Indian place names).",
            "  2. LLM Tool-Calling Engine (OpenAI-compatible endpoint): Structured slot extraction.",
            "  3. Telephony / Messaging: WhatsApp Business / Telegram Bot API / SMTP Email alerts.",
            "",
            "WHAT HAPPENS IF A DEPENDENCY GETS COSTLY OR STOPS WORKING:",
            "  - Dual-Engine Resilience (Already Built in Prototype): Every external API sits behind an adapter.",
            "  - If Wispr Flow API is unavailable/rate-limited -> instant fallback to Browser Web Speech /",
            "    open-weight Whisper-v3-Turbo self-hosted STT.",
            "  - If LLM API costs spike -> Deterministic Bharat NLU + Fuzzy Matcher handles 85%+ routine",
            "    booking turns locally in <20ms at $0 inference cost, escalating only complex turns to LLM.",
            "  - Safety net: Confidence <0.6 twice, angry callers, or pricing disputes always hand off to owner.",
        ],
    },
    {
        "title": "4. LAUNCH PLAN & GO-TO-MARKET",
        "subtitle": "Hyper-Local Cluster Adoption -> WhatsApp Referral Flywheel",
        "bullets": [
            "PHASE 1 (WEEKS 1-4) - GUJARAT PILOT (20 BUSINESSES):",
            "  - Onboard 20 AC repair, plumbing, and electrical shops across Ahmedabad & Vadodara clusters.",
            "  - Forward missed calls ('no-answer call forwarding') to Archana's virtual number in 2 minutes.",
            "  - Measure lead-capture rate, readback correction rate, and dialect accuracy daily via call logs.",
            "",
            "PHASE 2 (MONTHS 2-4) - TRADE ASSOCIATION & WHATSAPP LOOP:",
            "  - Every booking alert sent to owners & partners carries 'Powered by Archana Voice AI'.",
            "  - Partner with local appliance spare-parts distributors & Urban-style trade groups.",
            "  - Simple vernacular pricing: Free trial (30 calls/mo) -> Rs. 299/month unlimited missed-call rescue.",
            "",
            "PHASE 3 (MONTHS 5+) - MULTI-STATE BHARAT EXPANSION:",
            "  - Expand from Gujarati + Hindi to Marathi, Tamil, Telugu, and Kannada once dialect targets hold.",
        ],
    },
]


def pdf_escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_pdf(output_path: Path) -> None:
    objects: list[bytes] = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    # 1: Catalog, 2: Pages (placeholder), 3: Font Regular, 4: Font Bold
    font_regular = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    font_bold = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")

    page_obj_ids: list[int] = []
    # Reserve pages object at index 2 (id 3 after fonts? Wait: let's build pages first then catalog)
    # Easier: collect content streams first, then pages, then catalog.
    content_ids: list[int] = []
    for idx, slide in enumerate(SLIDES, start=1):
        lines: list[str] = []
        # Header bar accent rectangle (terracotta orange)
        lines.append("0.91 0.35 0.05 rg")
        lines.append("0 580 792 32 re f")
        # Slide footer
        lines.append("0.45 0.43 0.40 rg")
        lines.append("BT /F1 9 Tf 48 28 Td")
        lines.append(f"(Archana AI  |  Scaler x Wispr Flow - Build for Bharat  |  Slide {idx} of {len(SLIDES)}) Tj ET")

        # Title
        lines.append("0.10 0.09 0.08 rg")
        lines.append("BT /F2 22 Tf 48 532 Td")
        lines.append(f"({pdf_escape(slide['title'])}) Tj ET")

        # Subtitle
        lines.append("0.80 0.28 0.04 rg")
        lines.append("BT /F2 12 Tf 48 504 Td")
        lines.append(f"({pdf_escape(slide['subtitle'])}) Tj ET")

        # Divider line
        lines.append("0.88 0.86 0.84 RG 1 w 48 488 m 744 488 l S")

        # Body bullets
        y = 456
        lines.append("0.15 0.14 0.13 rg")
        for bullet in slide["bullets"]:
            if not bullet:
                y -= 10
                continue
            is_heading = bullet.endswith(":") and not bullet.startswith(" ")
            font = "/F2" if is_heading else "/F1"
            size = 12 if is_heading else 11
            lines.append(f"BT {font} {size} Tf 48 {y} Td ({pdf_escape(bullet)}) Tj ET")
            y -= 21 if is_heading else 18

        stream_bytes = "\n".join(lines).encode("latin-1", errors="replace")
        stream_obj = (
            f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"\nendstream"
        )
        content_ids.append(add_obj(stream_obj))

    pages_placeholder_idx = len(objects) + len(SLIDES) + 1
    for cid in content_ids:
        page_dict = (
            f"<< /Type /Page /Parent {pages_placeholder_idx} 0 R "
            f"/MediaBox [0 0 792 612] "
            f"/Resources << /Font << /F1 {font_regular} 0 R /F2 {font_bold} 0 R >> >> "
            f"/Contents {cid} 0 R >>"
        ).encode("ascii")
        page_obj_ids.append(add_obj(page_dict))

    kids_str = " ".join(f"{pid} 0 R" for pid in page_obj_ids)
    pages_id = add_obj(
        f"<< /Type /Pages /Kids [ {kids_str} ] /Count {len(page_obj_ids)} >>".encode("ascii")
    )
    assert pages_id == pages_placeholder_idx
    catalog_id = add_obj(f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("ascii"))

    # Write PDF with accurate xref byte offsets
    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for i, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out.extend(f"{i} 0 obj\n".encode("ascii"))
        out.extend(obj)
        out.extend(b"\nendobj\n")

    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))

    out.extend(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("ascii")
    )
    output_path.write_bytes(bytes(out))


if __name__ == "__main__":
    dest = Path(__file__).resolve().parent.parent / "Archana_Pitch_Deck.pdf"
    build_pdf(dest)
    print(f"Generated {dest} ({dest.stat().st_size} bytes)")
