"""Read visible Star Cineplex seat labels and rank contiguous seat groups."""

from collections import defaultdict
from math import ceil
from dataclasses import dataclass
import re


@dataclass(frozen=True)
class Seat:
    code: str
    row: str
    column: int
    category: str
    price: int
    available: bool


def parse_seat(cell):
    label = re.fullmatch(
        r"Row (\w+) seat ([A-Z]+\d+), ([^,]+), ([^,]+), ৳\s*([\d,]+)",
        cell["label"].strip(),
    )
    if not label or label[2] != cell["code"] or not cell["column"]:
        return None
    return Seat(
        label[2], label[1], int(cell["column"]), label[4],
        int(label[5].replace(",", "")),
        label[3].lower() == "available" and cell["available"],
    )


def together(block):
    return all(s.row == block[0].row and s.column == block[0].column + j
               for j, s in enumerate(block))


def groups(seats, count):
    """Screen-first row order. Use grid columns so aisles count as gaps."""
    rows = defaultdict(list)
    for seat in seats:
        rows[seat.row].append(seat)
    if not rows or count < 1:
        return []
    left = min(s.column for s in seats)
    right = max(s.column for s in seats)
    ranked, nearby = [], []
    eligible = defaultdict(list)
    for index, row in enumerate(rows.values()):
        if index < ceil(len(rows) / 3) and len(rows) > 1:
            continue
        for seat in row:
            if seat.available:
                eligible[index, seat.category, seat.price].append(seat)

    def score(index, block):
        horizontal = abs(2 * sum(s.column for s in block) / count - left - right)
        return horizontal / max(1, right-left) + abs(index / max(1, len(rows)-1) - .67)

    for (index, category, price), row in eligible.items():
        row.sort(key=lambda s: s.column)
        for i in range(len(row) - count + 1):
            block = row[i:i+count]
            gap = block[-1].column - block[0].column + 1 - count
            if together(block):
                ranked.append((score(index, block), block))
            elif 0 < gap <= 2:
                nearby.append((gap + score(index, block), block))
        # Two short runs directly in front of each other.
        behind = sorted(eligible.get((index+1, category, price), []), key=lambda s: s.column)
        for split in range(1, count):
            for i in range(len(row) - split + 1):
                front = row[i:i+split]
                if not together(front):
                    continue
                for j in range(len(behind) - (count-split) + 1):
                    back = behind[j:j+count-split]
                    offset = abs(front[0].column + front[-1].column
                                 - back[0].column - back[-1].column)
                    if offset <= 2 and together(back):
                        block = front + back
                        nearby.append((1 + offset / 2 + score(index, block), block))
    return [block for _, block in sorted(ranked or nearby, key=lambda pair: pair[0])]


def describe(block):
    codes = " ".join(s.code for s in block)
    kind = "" if together(block) else "SPLIT | "
    return f"{kind}{codes} | {block[0].category} | BDT {sum(s.price for s in block):,}"
