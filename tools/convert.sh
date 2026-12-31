#!/usr/bin/env bash
# 원본 img/ 폴더를 웹용 원본·썸네일로 변환하고 manifest.json을 원자적으로 갱신한다.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
IMG="$ROOT/img"
OUT="$ROOT/assets"
MANIFEST="$ROOT/manifest.json"
SIPS="$(command -v sips || true)"
FFMPEG="$(command -v ffmpeg || true)"
FFPROBE="$(command -v ffprobe || true)"

for tool in "$SIPS" "$FFMPEG" "$FFPROBE"; do
  if [[ -z "$tool" ]]; then
    echo "ERROR: sips, ffmpeg, ffprobe가 모두 필요합니다." >&2
    exit 1
  fi
done

DAY_DIRS=("7월12일(일)" "7월13일(월)" "7월14일(화)" "7월15일(수)")

mkdir -p "$OUT"
json_items=()

add_item() { # file thumb w h day type
  json_items+=("{\"file\":\"$1\",\"thumb\":\"$2\",\"w\":$3,\"h\":$4,\"day\":$5,\"type\":\"$6\"}")
}

get_dims() { # path -> "W H"
  "$SIPS" -g pixelWidth -g pixelHeight "$1" 2>/dev/null \
    | awk '/pixelWidth/{w=$2}/pixelHeight/{h=$2}END{print w, h}'
}

fingerprint() { # source -> relative-path|size|mtime
  local source="$1" size mtime
  size="$(stat -f '%z' "$source" 2>/dev/null || stat -c '%s' "$source")"
  mtime="$(stat -f '%m' "$source" 2>/dev/null || stat -c '%Y' "$source")"
  printf '%s|%s|%s' "${source#"$ROOT"/}" "$size" "$mtime"
}

needs_refresh() { # destination metadata fingerprint
  local destination="$1" metadata="$2" expected="$3"
  [[ -s "$destination" ]] || return 0
  # 기존 프로젝트의 첫 실행은 결과물을 신뢰하고 추적 정보만 생성한다.
  [[ -f "$metadata" ]] || return 1
  [[ "$(<"$metadata")" != "$expected" ]]
}

for i in 0 1 2 3; do
  day=$((i + 1))
  src="$IMG/${DAY_DIRS[$i]}"
  pdir="$OUT/photos/day$day"
  vdir="$OUT/videos/day$day"
  tdir="$OUT/thumbs/day$day"
  cdir="$OUT/.source-map/day$day"
  mkdir -p "$pdir" "$vdir" "$tdir" "$cdir"

  n=0
  while IFS= read -r f; do
    n=$((n + 1))
    base="$(printf '%03d' "$n")"
    dst="$pdir/$base.jpg"
    thumb="$tdir/$base.jpg"
    meta="$cdir/$base.photo"
    fp="$(fingerprint "$f")"
    version="${fp#*|}"; version="${version//|/-}"
    refresh=0
    if needs_refresh "$dst" "$meta" "$fp"; then refresh=1; fi

    if (( refresh )); then
      tmp="$pdir/.${base}.tmp.jpg"
      "$SIPS" -s format jpeg -s formatOptions 78 -Z 1600 "$f" --out "$tmp" >/dev/null
      mv "$tmp" "$dst"
    fi
    if (( refresh )) || [[ ! -s "$thumb" ]]; then
      tmp="$tdir/.${base}.tmp.jpg"
      "$SIPS" -s format jpeg -s formatOptions 76 -Z 640 "$dst" --out "$tmp" >/dev/null
      mv "$tmp" "$thumb"
    fi
    printf '%s' "$fp" > "$meta"

    read -r w h <<< "$(get_dims "$dst")"
    add_item "assets/photos/day$day/$base.jpg?v=$version" "assets/thumbs/day$day/$base.jpg?v=$version" \
      "${w:-1600}" "${h:-1200}" "$day" "photo"
  done < <(find "$src" -maxdepth 1 -type f \( -iname '*.heic' -o -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' \) | sort)

  m=0
  while IFS= read -r f; do
    m=$((m + 1))
    base="$(printf 'v%02d' "$m")"
    dst="$vdir/$base.mp4"
    thumb="$tdir/$base.jpg"
    meta="$cdir/$base.video"
    fp="$(fingerprint "$f")"
    version="${fp#*|}"; version="${version//|/-}"
    refresh=0
    if needs_refresh "$dst" "$meta" "$fp"; then refresh=1; fi

    if (( refresh )); then
      tmp="$vdir/.${base}.tmp.mp4"
      "$FFMPEG" -nostdin -y -i "$f" -vf "scale='min(1280,iw)':-2" -c:v libx264 -preset fast -crf 26 \
        -c:a aac -b:a 96k -movflags +faststart "$tmp" >/dev/null 2>&1
      mv "$tmp" "$dst"
    fi
    if (( refresh )) || [[ ! -s "$thumb" ]]; then
      tmp="$tdir/.${base}.tmp.jpg"
      "$FFMPEG" -nostdin -y -ss 0.1 -i "$dst" -frames:v 1 -vf "scale='min(640,iw)':-2" \
        -q:v 5 "$tmp" >/dev/null 2>&1
      mv "$tmp" "$thumb"
    fi
    printf '%s' "$fp" > "$meta"

    dims="$("$FFPROBE" -v error -select_streams v:0 -show_entries stream=width,height -of csv=s=x:p=0 "$dst")"
    IFS=x read -r w h _ <<< "$dims"
    add_item "assets/videos/day$day/$base.mp4?v=$version" "assets/thumbs/day$day/$base.jpg?v=$version" \
      "${w:-1280}" "${h:-720}" "$day" "video"
  done < <(find "$src" -maxdepth 1 -type f \( -iname '*.mov' -o -iname '*.mp4' \) | sort)

  echo "day$day: photos=$n videos=$m"
done

manifest_tmp="$(mktemp "$ROOT/.manifest.XXXXXX")"
items_tmp="$(mktemp "$ROOT/.manifest-items.XXXXXX")"
cleanup() {
  [[ -e "$manifest_tmp" ]] && rm -f "$manifest_tmp"
  [[ -e "$items_tmp" ]] && rm -f "$items_tmp"
}
trap cleanup EXIT
printf '%s\n' "${json_items[@]}" > "$items_tmp"
python3 - "$ROOT" "$items_tmp" "$manifest_tmp" <<'PY'
import json
import os
import sys

root_dir, items_path, manifest_path = sys.argv[1:]


def jpeg_display_dims(path):
    """JPEG SOF 크기와 EXIF Orientation(5~8은 90°/270° 회전)을 읽어 실제 표시 크기를 반환한다."""
    with open(path, "rb") as fp:
        data = fp.read()
    if len(data) < 4 or data[:2] != b"\xff\xd8":
        return None
    i = 2
    sof_w = sof_h = None
    orient = 1
    while i < len(data) - 1:
        if data[i] != 0xFF:
            i += 1
            continue
        marker = data[i + 1]
        while marker == 0xFF and i + 2 < len(data):
            i += 1
            marker = data[i + 1]
        i += 2
        if marker in (0xD8, 0xD9) or (0xD0 <= marker <= 0xD7) or marker == 0x01:
            continue
        if marker == 0xDA:
            break
        length = int.from_bytes(data[i : i + 2], "big")
        seg = data[i + 2 : i + length]
        if marker in (0xC0, 0xC1, 0xC2):
            sof_h = int.from_bytes(seg[1:3], "big")
            sof_w = int.from_bytes(seg[3:5], "big")
        elif marker == 0xE1 and seg.startswith(b"Exif\x00\x00"):
            tiff = seg[6:]
            endian = "little" if tiff[:2] == b"II" else "big"
            ifd_off = int.from_bytes(tiff[4:8], endian)
            if ifd_off + 2 <= len(tiff):
                count = int.from_bytes(tiff[ifd_off : ifd_off + 2], endian)
                for k in range(count):
                    ent = tiff[ifd_off + 2 + k * 12 : ifd_off + 2 + (k + 1) * 12]
                    if len(ent) < 12:
                        break
                    if int.from_bytes(ent[0:2], endian) == 0x0112:
                        orient = int.from_bytes(ent[8:10], endian)
                        break
        i += length
    if not sof_w or not sof_h:
        return None
    return (sof_h, sof_w) if orient in (5, 6, 7, 8) else (sof_w, sof_h)


with open(items_path, encoding="utf-8") as source:
    items = []
    for line_number, line in enumerate(source, 1):
        if not line.strip():
            continue
        try:
            item = json.loads(line)
        except json.JSONDecodeError as error:
            raise ValueError(f"invalid manifest item {line_number}: {line.rstrip()!r}") from error
        if item.get("type") == "photo":
            rel_path = item["file"].split("?", 1)[0]
            dims = jpeg_display_dims(os.path.join(root_dir, rel_path))
            if dims:
                item["w"], item["h"] = dims
        items.append(item)
manifest = {
    "days": ["Day 1 · 7/12 (일)", "Day 2 · 7/13 (월)", "Day 3 · 7/14 (화)", "Day 4 · 7/15 (수)"],
    "items": items,
}
with open(manifest_path, "w", encoding="utf-8") as destination:
    json.dump(manifest, destination, ensure_ascii=False, separators=(",", ":"))
    destination.write("\n")
PY
mv "$manifest_tmp" "$MANIFEST"
rm -f "$items_tmp"
trap - EXIT
echo "manifest: ${#json_items[@]} items"
node "$SCRIPT_DIR/mobile-videos.mjs"
echo "DONE"
