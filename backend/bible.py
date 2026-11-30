import re
from collections import deque
from functools import lru_cache
from unicodedata import normalize

import pymupdf


def unaccent(text):
    return "".join(char for char in normalize("NFD", text.casefold()) if not ("\u0300" <= char <= "\u036f"))


BOOKS = """Gênesis|Êxodo|Levítico|Números|Deuteronômio|Josué|Juízes|Rute|1 Samuel|2 Samuel|
1 Reis|2 Reis|1 Crônicas|2 Crônicas|Esdras|Neemias|Tobias|Judite|Ester|1 Macabeus|2 Macabeus|
Jó|Salmos|Provérbios|Eclesiastes|Cântico dos Cânticos|Sabedoria|Eclesiástico|Isaías|Jeremias|
Lamentações|Baruc|Ezequiel|Daniel|Oseias|Joel|Amós|Abdias|Jonas|Miqueias|Naum|Habacuque|
Sofonias|Ageu|Zacarias|Malaquias|Mateus|Marcos|Lucas|João|Atos dos Apóstolos|Romanos|
1 Coríntios|2 Coríntios|Gálatas|Efésios|Filipenses|Colossenses|1 Tessalonicenses|2 Tessalonicenses|
1 Timóteo|2 Timóteo|Tito|Filêmon|Hebreus|Tiago|1 Pedro|2 Pedro|1 João|2 João|3 João|Judas|Apocalipse"""
BOOK_NAMES = {unaccent(name.strip()): name.strip() for name in BOOKS.split("|")}
BOOK_NAMES.update({
    "habacuc": "Habacuque", "baruq": "Baruc", "baruch": "Baruc", "atos": "Atos dos Apóstolos",
    "obadias": "Abdias", "cantares": "Cântico dos Cânticos", "siracida": "Eclesiástico",
})
ORDINALS = {"i": "1", "ii": "2", "iii": "3", "primeira": "1", "segunda": "2", "terceira": "3",
            "primeiro": "1", "segundo": "2", "terceiro": "3"}
PREFIX = re.compile(
    r"^(?:livro d(?:e|o|a|os|as)|evangelho (?:segundo|de)|"
    r"(?:epistola|carta) (?:de sao paulo )?(?:de|a|ao|aos|as)) "
)
INDEX_TITLE = re.compile(r"^(?:(?:o )?(?:velho|antigo|novo) testamento|sumario|indice)$")


def is_bible_name(name):
    return re.search(r"\b(?:biblia|bible)\b", unaccent(name)) is not None


def canonical_book(title):
    label = " ".join(unaccent(title).split()).strip(" .:–—")
    prefix, separator, rest = label.partition(" ")
    number = ORDINALS.get(prefix, prefix if prefix in {"1", "2", "3"} else "")
    if number and separator:
        label = rest
    label = PREFIX.sub("", label).removeprefix("sao ")
    return BOOK_NAMES.get(f"{number} {label}" if number else label)


@lru_cache(maxsize=64)
def read_bible_books(path):
    by_name = {}
    with pymupdf.open(path) as pdf:
        def remember(title, page_number):
            name = canonical_book(title)
            if name and 1 <= page_number <= pdf.page_count:
                by_name[name] = min(page_number, by_name.get(name, page_number))

        for _, title, page_number in pdf.get_toc():
            remember(title, page_number)

        if len(by_name) < 2:
            visited = set()
            pending = deque(range(min(12, pdf.page_count)))
            while pending and len(visited) < 32:
                page_index = pending.popleft()
                if page_index in visited:
                    continue
                visited.add(page_index)
                page = pdf[page_index]
                for link in page.get_links():
                    target = link.get("page", -1)
                    if link.get("kind") != pymupdf.LINK_GOTO or not 0 <= target < pdf.page_count:
                        continue
                    title = page.get_textbox(link["from"])
                    if INDEX_TITLE.fullmatch(" ".join(unaccent(title).split())):
                        pending.append(target)
                    else:
                        remember(title, target + 1)

    if len(by_name) < 2:
        return []
    return [{"name": name, "page": page} for name, page in sorted(by_name.items(), key=lambda item: item[1])]
