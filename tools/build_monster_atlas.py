#!/usr/bin/env python3
"""
Construit l'atlas de la pietaille depuis le pack Tiny Swords.

**Une seule texture de base** : un `ParticleContainer` ne batche que si toutes
les particules partagent le meme atlas.

Les planches sources sont des bandes horizontales dont la cellule est carree,
de cote egal a la hauteur : `Gnoll_Walk.png` en 1536x192 fait 8 images de 192.
Chaque archetype embarque DEUX clips, course et attaque (joue a l'arret, au
contact). C'est ce volume qui impose `ATLAS_SIZE = 4096` : 2048 ne suffit pas.

⚠️ Quatre archetypes a distance (gnoll, slingshot-gnome, bomb-fish,
harpoon-shark) n'ont pas de `..._Attack.png`, seulement `..._Throw.png` ou
`..._Shoot.png` : `SOURCES` les reference explicitement plutot que de deviner
un nom de fichier.

Le manifeste publie, par archetype, la boite englobante du contenu NON
TRANSPARENT (union des deux clips, pour une echelle stable d'une image a
l'autre). C'est elle, pas la cellule en grande partie vide, que
`front/src/render/horde-renderer.ts` met a l'echelle de `PROJECTILE_HIT_RADIUS`.

**L'echelle est CUITE ici (`prescaled`), depuis le 7 novembre 2026.** Chaque
archetype est reechantillonne (Lanczos) pour que son contenu mesure exactement
`2 * PROJECTILE_HIT_RADIUS * BODY_SCALE * bodyScale` px : le renderer le
dessine alors a l'echelle 1, en `nearest`, un texel = un pixel entier d'ecran.
Avant, l'echelle (0,28 a 0,86) etait appliquee au rendu, et du pixel art a
echelle non entiere perd des rangees et rampe. `bodyScale` et
`PROJECTILE_HIT_RADIUS` sont lus dans `shared/` via `npx tsx` : une seule
source de verite. `BODY_SCALE` (1,25) est recopie de `horde-renderer.ts` ;
le renderer verifie l'accord et avertit en console s'il derive.

⚠️ **Parmi les elites, seuls les boss (troll, minotaure, ours) sont ranges.**
Les trois autres n'apparaissent jamais en jeu. Depuis que l'echelle est cuite,
l'atlas a de la place : l'outil imprime ce qu'il en reste.

    python3 tools/build_monster_atlas.py

Sortie : assets/tinyswords/derived/monsters.{png,webp} et monsters.json
⚠️ Derivee du pack, donc jamais committee. Voir NOTICE-assets.md.
"""

import json
import sys
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    sys.exit("Pillow manquant : python3 -m pip install Pillow")

ROOT = Path(__file__).resolve().parent.parent
MONSTERS = ROOT / "assets" / "tinyswords" / "Monsters"
OUT_DIR = ROOT / "assets" / "tinyswords" / "derived"

ATLAS_SIZE = 4096

# Recopie de `BODY_SCALE` dans front/src/render/horde-renderer.ts (le front
# n'est pas importable hors navigateur : il tire pixi.js). Le renderer compare
# le contenu cuit a sa propre cible et avertit si les deux divergent.
BODY_SCALE = 1.25

# Doit rester d'accord avec `ARCHETYPES` de shared/archetypes.ts, dans le meme
# ordre : l'index dans cette liste EST l'identifiant d'archetype.
#
# ⚠️ **Un `None` est un archetype QUI N'ENTRE PAS DANS L'ATLAS**, pas un oubli :
# il garde l'invariant « index == identifiant » tout en sautant les elites.
# Le manifeste ne publie que les archetypes ranges, chacun avec son `id`
# explicite : c'est ce champ que `HordeRenderer.adoptAtlas` lit.
#
# Troisieme colonne : la planche d'attaque (`_Throw.png`/`_Shoot.png` pour les
# archetypes a distance, voir la note du module).
SOURCES = [
    ("skull", "Skull/Skull_Run.png", "Skull/Skull_Attack.png"),
    ("gnoll", "Gnoll/Gnoll_Walk.png", "Gnoll/Gnoll_Throw.png"),
    ("spider", "Spider/Spider_Run.png", "Spider/Spider_Attack.png"),
    (
        "torch-goblin",
        "Torch Goblin/Torch Goblin_Run.png",
        "Torch Goblin/Torch Goblin_Attack.png",
    ),
    ("lizard", "Lizard/Lizard_Run.png", "Lizard/Lizard_Attack.png"),
    ("snake", "Snake/Snake_Run.png", "Snake/Snake_Attack.png"),
    ("gnome", "Gnome/Gnome_Run.png", "Gnome/Gnome_Attack.png"),
    (
        "slingshot-gnome",
        "Slingshot Gnome/Slingshot Gnome_Run.png",
        "Slingshot Gnome/Slingshot Gnome_Shoot.png",
    ),
    ("thief", "Thief/Thief_Run.png", "Thief/Thief_Attack.png"),
    ("giant-bat", "Giant Bat/Giant Bat_Move.png", "Giant Bat/Giant Bat_Attack.png"),
    ("bomb-fish", "Bomb Fish/Bomb Fish_Run.png", "Bomb Fish/Bomb Fish_Shoot.png"),
    ("hex-shaman", "Hex Shaman/Hex Shaman_Run.png", "Hex Shaman/Hex Shaman_Attack.png"),
    (
        "paddle-shark",
        "Paddle Shark/Paddle Shark_Run.png",
        "Paddle Shark/Paddle Shark_Attack.png",
    ),
    (
        "harpoon-shark",
        "Harpoon Shark/Harpoon Shark_Run.png",
        "Harpoon Shark/Harpoon Shark_Throw.png",
    ),
    # --- Elites (ARCHETYPES 14 a 19) : seuls les boss sont ranges. Voir ci-dessus.
    None,  # 14 spear-goblin
    ("bear", "Bear/Bear_Run.png", "Bear/Bear_Attack.png"),  # 15 — boss
    None,  # 16 panda
    None,  # 17 turtle
    ("minotaur", "Minotaur/Minotaur_Walk.png", "Minotaur/Minotaur_Attack.png"),  # 18 — boss
    ("troll", "Troll/Troll_Walk.png", "Troll/Troll_Attack.png"),  # 19 — BOSS_NAME
]


class Shelf:
    """
    L'etat mutable du rangement par etageres, partage par TOUS les
    archetypes et leurs deux clips : rien ne force un archetype ou un clip a
    commencer une nouvelle rangee.
    """

    def __init__(self) -> None:
        self.x = 0
        self.y = 0
        self.row_height = 0

    def place(self, cell: int, name: str, frame_index: int) -> tuple[int, int]:
        if self.x + cell > ATLAS_SIZE:
            self.x = 0
            self.y += self.row_height
            self.row_height = 0
        if self.y + cell > ATLAS_SIZE:
            sys.exit(
                f"atlas sature a {name} image {frame_index}. "
                f"Augmenter ATLAS_SIZE ou retirer des archetypes."
            )
        placed = (self.x, self.y)
        self.x += cell
        self.row_height = max(self.row_height, cell)
        return placed


def shared_scales() -> tuple[int, dict[str, float]]:
    """`PROJECTILE_HIT_RADIUS` et `bodyScale` par nom, lus dans `shared/` par tsx."""
    import subprocess

    script = (
        "Promise.all([import('./shared/archetypes.ts'), import('./shared/constants.ts')])"
        ".then(([a, c]) => console.log(JSON.stringify({hit: c.PROJECTILE_HIT_RADIUS,"
        " body: Object.fromEntries(a.ARCHETYPES.map((x) => [x.name, x.bodyScale]))})))"
    )
    try:
        out = subprocess.run(
            ["npx", "tsx", "-e", script], cwd=ROOT, capture_output=True, text=True, check=True
        ).stdout
    except (OSError, subprocess.CalledProcessError) as e:
        sys.exit(f"impossible de lire shared/ via `npx tsx` : {e}")
    data = json.loads(out.strip().splitlines()[-1])
    return int(data["hit"]), {k: float(v) for k, v in data["body"].items()}


def sheet_bbox(sheet: Image.Image) -> tuple[int, int, int, int] | None:
    """Union des boites de contenu de toutes les images d'une planche (repere cellule)."""
    cell = sheet.height
    union = None
    for f in range(sheet.width // cell):
        bbox = frame_bbox(sheet.crop((f * cell, 0, (f + 1) * cell, cell)))
        if bbox is None:
            continue
        union = (
            bbox
            if union is None
            else (
                min(union[0], bbox[0]),
                min(union[1], bbox[1]),
                max(union[2], bbox[2]),
                max(union[3], bbox[3]),
            )
        )
    return union


def load_sheet(path: Path) -> Image.Image:
    if not path.is_file():
        sys.exit(f"planche manquante : {path}")
    sheet = Image.open(path).convert("RGBA")
    if sheet.height == 0:
        sys.exit(f"{path} : hauteur nulle, planche invalide")
    if sheet.width % sheet.height != 0:
        sys.exit(f"{path} : largeur {sheet.width} non multiple de {sheet.height}")
    return sheet


def frame_bbox(frame: Image.Image) -> tuple[int, int, int, int] | None:
    """
    Boite englobante du contenu non transparent d'UNE image, dans le repere de
    la cellule (pas de l'atlas). `None` si l'image est entierement transparente.

    Passe par le canal alpha plutot que par `Image.getbbox(alpha_only=True)`,
    qui n'existe que depuis Pillow 9.2.
    """
    # Seuil sur l'alpha : le reechantillonnage Lanczos laisse un halo presque
    # transparent qui gonflerait la boite de quelques pixels.
    return frame.split()[-1].point(lambda a: 255 if a > 16 else 0).getbbox()


def pack_clip(
    atlas: Image.Image,
    shelf: Shelf,
    sheet: Image.Image,
    name: str,
    cell: int,
) -> tuple[dict, tuple[int, int, int, int] | None]:
    """
    Range toutes les images d'UNE planche (un clip) sur les etageres
    partagees, reechantillonnees a `cell` px (Lanczos), colle chaque image
    dans `atlas`, et rend :
    - le clip du manifeste (`frames`, `rects`) ;
    - la boite englobante UNION de ses propres images APRES cuisson (repere
      cellule), ou `None` si le clip entier est transparent.
    """
    native = sheet.height
    frames = sheet.width // native
    rects = []
    union: tuple[int, int, int, int] | None = None

    for f in range(frames):
        frame = sheet.crop((f * native, 0, (f + 1) * native, native))
        if cell != native:
            frame = frame.resize((cell, cell), Image.LANCZOS)
        x, y = shelf.place(cell, name, f)
        atlas.paste(frame, (x, y))
        rects.append({"x": x, "y": y, "w": cell, "h": cell})

        bbox = frame_bbox(frame)
        if bbox is not None:
            if union is None:
                union = bbox
            else:
                union = (
                    min(union[0], bbox[0]),
                    min(union[1], bbox[1]),
                    max(union[2], bbox[2]),
                    max(union[3], bbox[3]),
                )

    return {"frames": frames, "rects": rects}, union


def main() -> None:
    if not MONSTERS.is_dir():
        sys.exit(
            f"{MONSTERS} introuvable. Recuperer les assets :\n"
            "  cp deploy/.env.example .env && ./tools/fetch-assets.sh"
        )

    hit_radius, body_scales = shared_scales()
    atlas = Image.new("RGBA", (ATLAS_SIZE, ATLAS_SIZE), (0, 0, 0, 0))
    manifest = {
        "image": "monsters.png",
        "size": ATLAS_SIZE,
        # L'echelle est cuite : le renderer dessine a 1, en `nearest`.
        "prescaled": True,
        "archetypes": [],
    }
    shelf = Shelf()

    for archetype_id, source in enumerate(SOURCES):
        # Un trou : absent du manifeste, `HordeRenderer.draw` saute alors
        # silencieusement les entites de cet archetype.
        if source is None:
            continue
        name, run_relative, attack_relative = source
        run_sheet = load_sheet(MONSTERS / run_relative)
        attack_sheet = load_sheet(MONSTERS / attack_relative)
        if run_sheet.height != attack_sheet.height:
            sys.exit(
                f"{name} : cellule de course ({run_sheet.height}px) et "
                f"d'attaque ({attack_sheet.height}px) different — les deux "
                "clips d'un meme archetype doivent partager leur cellule."
            )
        native = run_sheet.height

        # La cible : le contenu cuit mesure ce que le renderer dessinerait a 1.
        # Le facteur se calcule sur l'union NATIVE des deux clips, comme le
        # renderer le faisait sur `bounds`.
        boxes = [b for b in (sheet_bbox(run_sheet), sheet_bbox(attack_sheet)) if b]
        content = max(max(b[2] - b[0] for b in boxes), max(b[3] - b[1] for b in boxes)) if boxes else native
        target = round(2 * hit_radius * BODY_SCALE * body_scales[name])
        cell = max(1, round(native * target / content))

        run_clip, run_bbox = pack_clip(atlas, shelf, run_sheet, f"{name} (course)", cell)
        attack_clip, attack_bbox = pack_clip(atlas, shelf, attack_sheet, f"{name} (attaque)", cell)

        # Boite englobante du CONTENU, union des deux clips : une echelle
        # unique par archetype.
        boxes = [b for b in (run_bbox, attack_bbox) if b is not None]
        if not boxes:
            # Planche entierement transparente (jamais vu sur le pack) :
            # repli sur la cellule entiere plutot qu'un build casse.
            bounds = {"x": 0, "y": 0, "w": cell, "h": cell}
        else:
            bx0 = min(b[0] for b in boxes)
            by0 = min(b[1] for b in boxes)
            bx1 = max(b[2] for b in boxes)
            by1 = max(b[3] for b in boxes)
            bounds = {"x": bx0, "y": by0, "w": bx1 - bx0, "h": by1 - by0}

        manifest["archetypes"].append(
            {
                "id": archetype_id,
                "name": name,
                "cell": cell,
                "bounds": bounds,
                "targetPx": target,
                "clips": {"run": run_clip, "attack": attack_clip},
            }
        )
        print(
            f"  {name:<18} course {run_clip['frames']} images, "
            f"attaque {attack_clip['frames']} images, "
            f"contenu {bounds['w']}x{bounds['h']}px pour {target} vises "
            f"(cellule {native} -> {cell}px)"
        )

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Le meme atlas en double : le front charge le WebP (sans perte, plus leger) ;
    # le PNG sert encore les versions deployees avant lui.
    atlas.save(OUT_DIR / "monsters.png")
    atlas.save(OUT_DIR / "monsters.webp", lossless=True, quality=100, method=6)
    (OUT_DIR / "monsters.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8")

    used = sum(
        r["w"] * r["h"]
        for a in manifest["archetypes"]
        for clip in a["clips"].values()
        for r in clip["rects"]
    )
    print(
        f"\nAtlas ecrit dans {OUT_DIR}\n"
        f"  {len(manifest['archetypes'])} archetypes, "
        f"{used / 1e6:.2f} Mpx utilises sur {ATLAS_SIZE**2 / 1e6:.2f} disponibles"
    )
    print("⚠️ Derive du pack : ne pas committer. Deposer sur MinIO.")


if __name__ == "__main__":
    main()
