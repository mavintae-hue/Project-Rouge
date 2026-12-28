"use client";

import { Application, Assets, Container, Graphics, Sprite, Text, Texture } from "pixi.js";
import { getCurrentFloor, getPartyAvgLevel } from "./engine";
import {
  HEX_RADIUS,
  HEX_TILT_Y,
  hexDistance,
  hexKey,
  hexPolygonPoints,
  hexReachable,
  hexToScreen,
  screenToHex,
} from "./hex";
import { getDifficultyColor, getDifficultyLabel } from "./monsters";
import { SPELLS } from "./spells";
import { FloatingEvent, HexTile, WorldState } from "./types";

/**
 * Existing Nano Banana 3 painted assets (loaded immediately from public/assets/).
 * Drop-in swap manifest: whenever Nano Banana 3 quota resets, add new PNGs
 * under public/assets/sprites/<key>.png and add the key here!
 */
const PAINTED_ASSETS: Record<string, string> = {
  hero_fighter: "/assets/sprites/hero_fighter.png",
  hero_rogue: "/assets/sprites/hero_rogue.png",
  hero_wizard: "/assets/sprites/hero_wizard.png",
  enemy_skeleton: "/assets/sprites/enemy_skeleton.png",
  enemy_goblin: "/assets/sprites/enemy_goblin.png",
  enemy_cultist: "/assets/sprites/enemy_cultist.png",
  enemy_golem: "/assets/sprites/enemy_golem.png",
  boss_warden: "/assets/sprites/boss_warden.png",
  prop_pillar: "/assets/props/prop_pillar.png",
  prop_brazier: "/assets/props/prop_brazier.png",
  prop_shrine: "/assets/props/prop_shrine.png",
};

interface FloatFx {
  node: Text;
  vy: number;
  life: number;
  maxLife: number;
}

interface BurstFx {
  gfx: Graphics;
  color: number;
  maxR: number;
  life: number;
  maxLife: number;
}

export interface HexRendererCallbacks {
  onHexClick: (q: number, r: number) => void;
  onHexHover?: (q: number | null, r: number | null) => void;
}

export class HexWorldRenderer {
  private app: Application | null = null;
  private world = new Container();
  private terrainLayer = new Container();
  private overlayLayer = new Container();
  private entityLayer = new Container();
  private vfxLayer = new Container();

  private textures = new Map<string, Texture>();
  private entityNodes = new Map<string, Container>();
  private displayPos = new Map<string, { q: number; r: number }>();
  private glowNodes: Array<{ gfx: Graphics; phase: number }> = [];
  private floats: FloatFx[] = [];
  private bursts: BurstFx[] = [];

  private state: WorldState | null = null;
  private lastFloorBuilt = -1;
  private hovered: { q: number; r: number } | null = null;
  private elapsed = 0;
  private shakeTime = 0;
  private shakePower = 0;
  private destroyed = false;
  private camZoom = 1.0;
  private manualPanOffset = { x: 0, y: 0 };
  private isPanning = false;
  private lastPan = { x: 0, y: 0 };
  private wheelHandler: ((e: WheelEvent) => void) | null = null;
  private callbacks: HexRendererCallbacks;

  constructor(callbacks: HexRendererCallbacks) {
    this.callbacks = callbacks;
  }

  public async init(host: HTMLElement): Promise<void> {
    const app = new Application();
    try {
      await app.init({
        preference: "webgl",
        resizeTo: host,
        backgroundAlpha: 0,
        antialias: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        autoDensity: true,
      });
    } catch {
      await app.init({ resizeTo: host, backgroundAlpha: 0, antialias: true });
    }
    if (this.destroyed) {
      app.destroy(false, { children: true });
      return;
    }

    this.app = app;
    host.appendChild(app.canvas);
    app.canvas.style.display = "block";
    app.canvas.style.width = "100%";
    app.canvas.style.height = "100%";
    app.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    this.terrainLayer.sortableChildren = true;
    this.entityLayer.sortableChildren = true;

    this.world.addChild(
      this.terrainLayer,
      this.overlayLayer,
      this.entityLayer,
      this.vfxLayer
    );
    app.stage.addChild(this.world);

    // Load all existing Nano Banana 3 painted textures
    await Promise.all(
      Object.entries(PAINTED_ASSETS).map(async ([k, url]) => {
        try {
          const t = await Assets.load<Texture>(url);
          if (t) this.textures.set(k, t);
        } catch {
          // Graceful fallback
        }
      })
    );

    if (this.destroyed) {
      app.destroy(false, { children: true });
      return;
    }

    // Build cohesive painted-style Canvas textures for interim classes/monsters/NPCs
    this.buildInterimPaintedTextures();

    app.stage.eventMode = "static";
    app.stage.hitArea = app.screen;

    app.stage.on("pointermove", (e) => {
      if (this.isPanning) {
        this.manualPanOffset.x += e.global.x - this.lastPan.x;
        this.manualPanOffset.y += e.global.y - this.lastPan.y;
        this.lastPan = { x: e.global.x, y: e.global.y };
        return;
      }
      if (!this.state) return;
      const local = this.world.toLocal(e.global);
      const hc = screenToHex(local.x, local.y, 0);
      const floor = getCurrentFloor(this.state);
      const exists = floor.tiles.some((t) => t.q === hc.q && t.r === hc.r);
      const changed =
        (this.hovered?.q ?? 999) !== (exists ? hc.q : 999) ||
        (this.hovered?.r ?? 999) !== (exists ? hc.r : 999);
      if (changed) {
        this.hovered = exists ? hc : null;
        this.callbacks.onHexHover?.(exists ? hc.q : null, exists ? hc.r : null);
        this.drawOverlays();
      }
    });

    app.stage.on("pointerdown", (e) => {
      if (e.button === 1 || e.button === 2) {
        this.isPanning = true;
        this.lastPan = { x: e.global.x, y: e.global.y };
      }
    });
    const stopPan = () => {
      this.isPanning = false;
    };
    app.stage.on("pointerup", stopPan);
    app.stage.on("pointerupoutside", stopPan);

    app.stage.on("pointertap", (e) => {
      if (e.button === 1 || e.button === 2 || !this.state || this.state.modal) return;
      const local = this.world.toLocal(e.global);
      const hc = screenToHex(local.x, local.y, 0);
      const floor = getCurrentFloor(this.state);
      if (floor.tiles.some((t) => t.q === hc.q && t.r === hc.r)) {
        this.callbacks.onHexClick(hc.q, hc.r);
      }
    });

    this.wheelHandler = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.09 : 0.92;
      this.camZoom = Math.max(0.68, Math.min(1.65, this.camZoom * factor));
      this.world.scale.set(this.camZoom);
    };
    app.canvas.addEventListener("wheel", this.wheelHandler, { passive: false });

    app.renderer.on("resize", () => {
      if (this.app) this.app.stage.hitArea = this.app.screen;
    });

    app.ticker.add((t) => this.update(t.deltaMS / 1000));

    if (this.state) this.syncState(this.state);
  }

  /**
   * Generate crisp inked dark-fantasy painted silhouette textures on offscreen canvases
   * for new v2 heroes/monsters/NPCs until fresh Nano Banana 3 PNGs replace them.
   */
  private buildInterimPaintedTextures(): void {
    const makeCanvasTex = (w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d")!;
      draw(ctx);
      return Texture.from(c);
    };

    const drawHumanoid = (
      ctx: CanvasRenderingContext2D,
      cloakColor: string,
      armorColor: string,
      accent: string,
      weapon: "mace" | "bow" | "shield" | "staff" | "banner"
    ) => {
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#120e0b";
      // Cloak
      ctx.fillStyle = cloakColor;
      ctx.beginPath();
      ctx.moveTo(42, 46);
      ctx.quadraticCurveTo(22, 108, 34, 134);
      ctx.lineTo(94, 134);
      ctx.quadraticCurveTo(106, 98, 86, 46);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Torso armor
      ctx.fillStyle = armorColor;
      ctx.beginPath();
      ctx.roundRect(42, 52, 44, 54, 12);
      ctx.fill();
      ctx.stroke();

      // Accent sash
      ctx.fillStyle = accent;
      ctx.fillRect(58, 54, 12, 52);

      // Boots
      ctx.fillStyle = "#2b211a";
      ctx.fillRect(46, 106, 14, 30);
      ctx.strokeRect(46, 106, 14, 30);
      ctx.fillRect(68, 106, 14, 30);
      ctx.strokeRect(68, 106, 14, 30);

      // Head / Hood
      ctx.fillStyle = cloakColor;
      ctx.beginPath();
      ctx.arc(64, 34, 21, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#d9b491";
      ctx.beginPath();
      ctx.arc(66, 36, 12, 0, Math.PI * 2);
      ctx.fill();
      // Rim glow eyes
      ctx.fillStyle = accent;
      ctx.fillRect(66, 33, 4, 3);
      ctx.fillRect(72, 33, 4, 3);

      // Weapon
      if (weapon === "mace") {
        ctx.strokeStyle = "#d9a13b";
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(92, 95);
        ctx.lineTo(108, 36);
        ctx.stroke();
        ctx.fillStyle = "#fde68a";
        ctx.beginPath();
        ctx.arc(108, 32, 12, 0, Math.PI * 2);
        ctx.fill();
      } else if (weapon === "bow") {
        ctx.strokeStyle = "#8b5a2b";
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(88, 72, 32, -1.2, 1.2);
        ctx.stroke();
      } else if (weapon === "shield") {
        ctx.fillStyle = "#1e3a5f";
        ctx.strokeStyle = "#e5b34e";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(86, 52);
        ctx.lineTo(114, 62);
        ctx.lineTo(108, 102);
        ctx.lineTo(94, 114);
        ctx.lineTo(82, 98);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (weapon === "banner") {
        ctx.strokeStyle = "#8c6b3d";
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(96, 134);
        ctx.lineTo(96, 18);
        ctx.stroke();
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.moveTo(96, 20);
        ctx.lineTo(122, 32);
        ctx.lineTo(96, 50);
        ctx.closePath();
        ctx.fill();
      }
    };

    this.textures.set("hero_cleric", makeCanvasTex(128, 144, (ctx) => drawHumanoid(ctx, "#d8ccb8", "#ebe1cf", "#f5c76b", "mace")));
    this.textures.set("hero_ranger", makeCanvasTex(128, 144, (ctx) => drawHumanoid(ctx, "#234731", "#3a2f24", "#4ade80", "bow")));
    this.textures.set("hero_paladin", makeCanvasTex(128, 144, (ctx) => drawHumanoid(ctx, "#1f3554", "#94a3b8", "#60a5fa", "shield")));
    this.textures.set("npc_recruiter", makeCanvasTex(128, 144, (ctx) => drawHumanoid(ctx, "#542a26", "#423730", "#f59e0b", "banner")));
    this.textures.set("npc_quest", makeCanvasTex(128, 144, (ctx) => drawHumanoid(ctx, "#3d2f52", "#2e2838", "#e5c17b", "staff")));

    // Acidic Ooze
    this.textures.set(
      "enemy_ooze",
      makeCanvasTex(120, 100, (ctx) => {
        const g = ctx.createRadialGradient(54, 48, 8, 60, 62, 46);
        g.addColorStop(0, "#86efac");
        g.addColorStop(0.65, "#16a34a");
        g.addColorStop(1, "#052e16");
        ctx.fillStyle = g;
        ctx.strokeStyle = "#0a1f12";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(16, 78);
        ctx.bezierCurveTo(10, 26, 42, 16, 60, 20);
        ctx.bezierCurveTo(96, 16, 110, 46, 104, 78);
        ctx.quadraticCurveTo(60, 92, 16, 78);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "rgba(220,252,231,0.55)";
        ctx.beginPath();
        ctx.arc(44, 44, 8, 0, Math.PI * 2);
        ctx.arc(72, 58, 5, 0, Math.PI * 2);
        ctx.fill();
      })
    );

    // Crag Ogre
    this.textures.set(
      "enemy_ogre",
      makeCanvasTex(150, 160, (ctx) => {
        ctx.strokeStyle = "#140e0a";
        ctx.lineWidth = 5;
        ctx.fillStyle = "#5f6e49";
        ctx.beginPath();
        ctx.roundRect(30, 42, 90, 88, 28);
        ctx.fill();
        ctx.stroke();
        // Loincloth
        ctx.fillStyle = "#3f2e21";
        ctx.fillRect(38, 104, 74, 30);
        ctx.strokeRect(38, 104, 74, 30);
        // Head
        ctx.fillStyle = "#6c7c52";
        ctx.beginPath();
        ctx.arc(75, 34, 24, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Tusks & eyes
        ctx.fillStyle = "#f5f5dc";
        ctx.fillRect(62, 42, 6, 10);
        ctx.fillRect(82, 42, 6, 10);
        ctx.fillStyle = "#f59e0b";
        ctx.fillRect(64, 28, 6, 5);
        ctx.fillRect(80, 28, 6, 5);
        // Greatclub
        ctx.fillStyle = "#543b25";
        ctx.save();
        ctx.translate(122, 96);
        ctx.rotate(-0.35);
        ctx.beginPath();
        ctx.roundRect(-12, -78, 26, 90, 10);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      })
    );

    // Undead Barrow Wight
    this.textures.set(
      "enemy_undead",
      makeCanvasTex(128, 148, (ctx) => drawHumanoid(ctx, "#1e293b", "#334155", "#38bdf8", "mace"))
    );

    // Ignivar, Elder Red Dragon Boss
    this.textures.set(
      "boss_dragon",
      makeCanvasTex(240, 200, (ctx) => {
        ctx.strokeStyle = "#1a0808";
        ctx.lineWidth = 5;
        // Wings
        ctx.fillStyle = "#7f1d1d";
        ctx.beginPath();
        ctx.moveTo(110, 96);
        ctx.lineTo(14, 18);
        ctx.lineTo(38, 92);
        ctx.lineTo(74, 118);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(130, 96);
        ctx.lineTo(226, 18);
        ctx.lineTo(202, 92);
        ctx.lineTo(166, 118);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Body
        const g = ctx.createRadialGradient(120, 110, 10, 120, 122, 72);
        g.addColorStop(0, "#f59e0b");
        g.addColorStop(0.35, "#dc2626");
        g.addColorStop(1, "#450a0a");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(120, 122, 54, 48, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Neck & Head
        ctx.fillStyle = "#b91c1c";
        ctx.beginPath();
        ctx.roundRect(96, 44, 48, 52, 16);
        ctx.fill();
        ctx.stroke();
        // Horns
        ctx.fillStyle = "#f5d08a";
        ctx.beginPath();
        ctx.moveTo(100, 48);
        ctx.lineTo(80, 12);
        ctx.lineTo(110, 44);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(140, 48);
        ctx.lineTo(160, 12);
        ctx.lineTo(130, 44);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Burning eyes & jaw glow
        ctx.fillStyle = "#fde047";
        ctx.beginPath();
        ctx.arc(108, 66, 5, 0, Math.PI * 2);
        ctx.arc(132, 66, 5, 0, Math.PI * 2);
        ctx.fill();
      })
    );
  }

  public syncState(state: WorldState): void {
    this.state = state;
    if (!this.app) return;

    if (this.lastFloorBuilt !== state.floorNumber) {
      this.lastFloorBuilt = state.floorNumber;
      this.manualPanOffset = { x: 0, y: 0 };
      this.displayPos.clear();
      this.rebuildTerrain();
    }

    this.syncEntities();
    this.drawOverlays();
  }

  public playEvents(events: FloatingEvent[]): void {
    if (!this.app) return;
    for (const ev of events) {
      if (ev.q === undefined || ev.r === undefined) continue;
      const pos = hexToScreen(ev.q, ev.r, 0);
      this.spawnFloat(pos.x, pos.y - 68, ev.text, ev.color ?? 0xfde68a, ev.isCrit ? 24 : 18);
      if (ev.type === "damage" || ev.type === "aoe") {
        this.spawnBurst(pos.x, pos.y - 16, ev.color ?? 0xf97316, ev.type === "aoe" ? 96 : 44);
        this.shakePower = Math.max(this.shakePower, ev.isCrit || ev.type === "aoe" ? 8 : 4);
        this.shakeTime = Math.max(this.shakeTime, 0.22);
      } else if (ev.type === "heal" || ev.type === "loot" || ev.type === "levelup") {
        this.spawnBurst(pos.x, pos.y - 18, ev.color ?? 0x4ade80, 52);
      }
    }
  }

  private spawnFloat(x: number, y: number, text: string, color: number, size: number): void {
    const node = new Text({
      text,
      style: {
        fontFamily: "Georgia, serif",
        fontSize: size,
        fontWeight: "bold",
        fill: color,
        stroke: { color: 0x09080c, width: 4 },
        padding: 4,
      },
    });
    node.anchor.set(0.5);
    node.position.set(x, y);
    this.vfxLayer.addChild(node);
    this.floats.push({ node, vy: -48, life: 0, maxLife: 1.15 });
  }

  private spawnBurst(x: number, y: number, color: number, maxR: number): void {
    const gfx = new Graphics();
    gfx.position.set(x, y);
    this.vfxLayer.addChild(gfx);
    this.bursts.push({ gfx, color, maxR, life: 0, maxLife: 0.42 });
  }

  private rebuildTerrain(): void {
    this.terrainLayer.removeChildren();
    this.glowNodes = [];
    if (!this.state) return;
    const floor = getCurrentFloor(this.state);
    const poly = hexPolygonPoints(HEX_RADIUS - 1, HEX_TILT_Y);

    for (const tile of floor.tiles) {
      const { x, y } = hexToScreen(tile.q, tile.r, tile.elev);
      const g = new Graphics();
      g.position.set(x, y);
      g.zIndex = Math.round(y * 10);

      let top = 0x35432e;
      let side = 0x1f261b;
      let rim = 0x4f6344;

      switch (tile.terrain) {
        case "grass":
          top = (tile.q + tile.r) % 2 === 0 ? 0x3a4d33 : 0x33452d;
          side = 0x20281c;
          rim = 0x58724c;
          break;
        case "tall_grass":
          top = 0x264129;
          side = 0x172419;
          rim = 0x4ade80;
          break;
        case "road":
          top = 0x615544;
          side = 0x332c23;
          rim = 0x87765e;
          break;
        case "forest":
          top = 0x1e2c1f;
          side = 0x121912;
          rim = 0x2f4531;
          break;
        case "stone":
          top = 0x464a57;
          side = 0x22252d;
          rim = 0x6e7487;
          break;
        case "crypt_floor":
          top = (tile.q + tile.r) % 2 === 0 ? 0x2d2e3a : 0x272833;
          side = 0x15151d;
          rim = 0x474859;
          break;
        case "crypt_mist":
          top = 0x312342;
          side = 0x1b1326;
          rim = 0xa855f7;
          break;
        case "pillar":
          top = 0x2f2e36;
          side = 0x15141a;
          rim = 0x52505e;
          break;
        case "ash":
          top = (tile.q + tile.r) % 2 === 0 ? 0x332b29 : 0x2c2423;
          side = 0x1a1514;
          rim = 0x524542;
          break;
        case "ash_wild":
          top = 0x40211c;
          side = 0x21110f;
          rim = 0xf97316;
          break;
        case "lava":
          top = 0xd9480f;
          side = 0x7c2d12;
          rim = 0xfbbf24;
          break;
        case "bonfire":
          top = 0x4d3f31;
          side = 0x292119;
          rim = 0xf59e0b;
          break;
        case "gate_sealed":
          top = 0x3d1c47;
          side = 0x1e0e24;
          rim = 0xd946ef;
          break;
        case "gate_open":
          top = 0x4f3d16;
          side = 0x291f0b;
          rim = 0xfde047;
          break;
        case "chest":
          top = 0x4a3d28;
          side = 0x261f14;
          rim = 0xfbbf24;
          break;
      }

      // 2.5D Extruded Skirt (depth!)
      const skirtH = 18 + tile.elev * 14;
      for (let i = 0; i < 3; i++) {
        const x1 = poly[i * 2];
        const y1 = poly[i * 2 + 1];
        const x2 = poly[(i + 1) * 2];
        const y2 = poly[(i + 1) * 2 + 1];
        g.poly([x1, y1, x2, y2, x2, y2 + skirtH, x1, y1 + skirtH]).fill({
          color: i === 1 ? side : side - 0x050505,
        });
      }

      // Top hex face
      g.poly(poly).fill({ color: top }).stroke({ width: 1.5, color: rim, alpha: 0.72 });

      // Encounter zone subtle indicator
      if (tile.encounterZone) {
        g.circle(0, 0, 4).fill({
          color: tile.terrain === "tall_grass" ? 0x4ade80 : tile.terrain === "crypt_mist" ? 0xc084fc : 0xf97316,
          alpha: 0.45,
        });
      }

      // Static landmark visuals
      if (tile.terrain === "bonfire") {
        const glow = new Graphics();
        glow.circle(0, -14, 78).fill({ color: 0xf59e0b, alpha: 0.16 });
        glow.circle(0, -14, 38).fill({ color: 0xfbbf24, alpha: 0.22 });
        glow.blendMode = "add";
        g.addChild(glow);
        this.glowNodes.push({ gfx: glow, phase: 0.4 });
        const tex = this.textures.get("prop_brazier");
        if (tex) {
          const spr = new Sprite(tex);
          spr.anchor.set(0.5, 0.88);
          spr.scale.set(66 / tex.height);
          g.addChild(spr);
        }
      } else if (tile.terrain === "pillar" || tile.terrain === "forest") {
        const tex = this.textures.get("prop_pillar");
        if (tex && tile.terrain === "pillar") {
          const spr = new Sprite(tex);
          spr.anchor.set(0.5, 0.9);
          spr.scale.set(82 / tex.height);
          g.addChild(spr);
        } else {
          // Stylized dark pine tree silhouette for Whispering Wilds border
          const tree = new Graphics();
          tree.rect(-4, -18, 8, 20).fill(0x3b281a);
          tree.poly([0, -68, 22, -24, -22, -24]).fill(0x1f3a27).stroke({ width: 1.5, color: 0x0e1c12 });
          tree.poly([0, -52, 26, -12, -26, -12]).fill(0x284d32).stroke({ width: 1.5, color: 0x0e1c12 });
          g.addChild(tree);
        }
      } else if (tile.terrain === "gate_sealed" || tile.terrain === "gate_open") {
        const tex = this.textures.get("prop_shrine");
        if (tex) {
          const spr = new Sprite(tex);
          spr.anchor.set(0.5, 0.88);
          spr.scale.set(78 / tex.height);
          spr.tint = tile.terrain === "gate_open" ? 0xffffff : 0xc084fc;
          g.addChild(spr);
        }
      } else if (tile.terrain === "chest") {
        const box = new Graphics();
        box.roundRect(-14, -16, 28, 18, 4).fill(0x854d0e).stroke({ width: 2, color: 0xfde047 });
        box.rect(-3, -10, 6, 6).fill(0xfde047);
        g.addChild(box);
      }

      this.terrainLayer.addChild(g);
    }
  }

  private drawOverlays(): void {
    this.overlayLayer.removeChildren();
    if (!this.state) return;
    const floor = getCurrentFloor(this.state);
    const g = new Graphics();
    const poly = hexPolygonPoints(HEX_RADIUS - 3, HEX_TILT_Y);

    const drawHex = (q: number, r: number, color: number, fillA: number, strokeA: number, elev = 0) => {
      const { x, y } = hexToScreen(q, r, elev);
      const pts: number[] = [];
      for (let i = 0; i < poly.length; i += 2) {
        pts.push(x + poly[i], y + poly[i + 1]);
      }
      g.poly(pts).fill({ color, alpha: fillA }).stroke({ width: 2, color, alpha: strokeA });
    };

    // Seamless combat overlays!
    if (this.state.combat) {
      const activeHero =
        this.state.party.find((h) => h.id === this.state!.combat!.activeHeroId && h.alive) ??
        this.state.party.find((h) => h.alive);
      if (activeHero) {
        const act = this.state.combat.selectedAction;
        if (act === "move" && activeHero.movesLeft > 0) {
          const reach = hexReachable(
            { q: activeHero.q, r: activeHero.r },
            activeHero.movesLeft,
            (q, r) => {
              const t = floor.tiles.find((tt) => tt.q === q && tt.r === r);
              if (!t || !t.walkable) return false;
              if (this.state!.party.some((h) => h.alive && h.id !== activeHero.id && h.q === q && h.r === r)) return false;
              if (this.state!.combat!.enemies.some((e) => e.alive && e.q === q && e.r === r)) return false;
              return true;
            }
          );
          for (const k of reach.keys()) {
            const [rq, rr] = k.split(",").map(Number);
            drawHex(rq, rr, 0x3b82f6, 0.22, 0.65);
          }
        } else if (act === "attack") {
          for (const e of this.state.combat.enemies) {
            if (e.alive) drawHex(e.q, e.r, 0xef4444, 0.28, 0.9);
          }
        } else if (typeof act === "object" && "spellId" in act) {
          const sp = SPELLS[act.spellId];
          if (sp && this.hovered) {
            const dist = hexDistance({ q: activeHero.q, r: activeHero.r }, this.hovered);
            if (dist <= sp.rangeHex) {
              for (const t of floor.tiles) {
                if (hexDistance(t, this.hovered) <= sp.aoeRadius) {
                  drawHex(t.q, t.r, 0xf59e0b, 0.34, 0.95);
                }
              }
            }
          }
        }
      }
    }

    if (this.hovered) {
      const t = floor.tiles.find((tt) => tt.q === this.hovered!.q && tt.r === this.hovered!.r);
      drawHex(this.hovered.q, this.hovered.r, 0xfde68a, 0.16, 0.9, t?.elev ?? 0);
    }

    this.overlayLayer.addChild(g);
  }

  private syncEntities(): void {
    if (!this.state) return;
    const floor = getCurrentFloor(this.state);
    const partyAvgLv = getPartyAvgLevel(this.state);
    const activeIds = new Set<string>();

    const upsert = (
      id: string,
      spriteKey: string,
      q: number,
      r: number,
      facing: "left" | "right",
      heightPx: number,
      ringColor?: number,
      badge?: { text: string; color: number },
      hpRatio?: number,
      hpColor?: number
    ) => {
      activeIds.add(id);
      let c = this.entityNodes.get(id);
      if (!c) {
        c = new Container();
        const shadow = new Graphics();
        shadow.ellipse(0, 4, heightPx * 0.28, heightPx * 0.12).fill({ color: 0x000000, alpha: 0.55 });
        c.addChild(shadow);

        const tex = this.textures.get(spriteKey);
        if (tex) {
          const spr = new Sprite(tex);
          spr.label = "sprite";
          spr.anchor.set(0.5, 0.9);
          const sc = heightPx / (tex.height || 1);
          spr.scale.set(sc);
          c.addChild(spr);
        }
        this.entityNodes.set(id, c);
        this.entityLayer.addChild(c);
        this.displayPos.set(id, { q, r });
      }

      const spr = c.getChildByLabel("sprite") as Sprite | null;
      if (spr) {
        const sc = heightPx / (spr.texture.height || 1);
        spr.scale.set(facing === "left" ? -sc : sc, sc);
      }

      const oldMeta = c.getChildByLabel("meta");
      if (oldMeta) c.removeChild(oldMeta);
      const meta = new Container();
      meta.label = "meta";

      if (ringColor !== undefined) {
        const ring = new Graphics();
        ring.ellipse(0, 4, heightPx * 0.34, heightPx * 0.16).stroke({ width: 2.2, color: ringColor, alpha: 0.85 });
        meta.addChild(ring);
      }
      if (hpRatio !== undefined && hpColor !== undefined) {
        const bw = heightPx >= 100 ? 64 : 42;
        const yOff = -heightPx + 4;
        const bg = new Graphics();
        bg.roundRect(-bw / 2 - 1, yOff - 1, bw + 2, 7, 2).fill({ color: 0x09080c, alpha: 0.9 });
        bg.roundRect(-bw / 2, yOff, bw * Math.max(0, Math.min(1, hpRatio)), 5, 2).fill({ color: hpColor });
        meta.addChild(bg);
      }
      if (badge) {
        const yOff = hpRatio !== undefined ? -heightPx - 4 : -heightPx - 2;
        const txt = new Text({
          text: badge.text,
          style: {
            fontFamily: "system-ui, sans-serif",
            fontSize: 10,
            fontWeight: "bold",
            fill: badge.color,
            stroke: { color: 0x09080c, width: 3 },
            padding: 2,
          },
        });
        txt.anchor.set(0.5, 1);
        txt.position.set(0, yOff);
        meta.addChild(txt);
      }
      c.addChild(meta);
    };

    // 1. Soul Pile beacon (corpse run!)
    if (this.state.soulPile && this.state.soulPile.floor === floor.floor) {
      upsert(
        "soul_pile",
        "prop_shrine",
        this.state.soulPile.q,
        this.state.soulPile.r,
        "right",
        64,
        0x38bdf8,
        { text: "★ SOUL PILE", color: 0x7dd3fc }
      );
    }

    // 2. Friendly NPCs
    for (const npc of floor.npcs) {
      const qState = npc.questId ? this.state.quests[npc.questId]?.status : undefined;
      const badge =
        npc.role === "recruiter"
          ? { text: "ALLY", color: 0x4ade80 }
          : qState === "ready"
            ? { text: "? TURN IN", color: 0xfde047 }
            : qState === "available"
              ? { text: "! QUEST", color: 0xfbbf24 }
              : undefined;
      upsert(npc.id, npc.spriteKey, npc.q, npc.r, "right", 72, 0xfbbf24, badge);
    }

    // 3. Overworld Fixed Packs (with visible Level & Difficulty!) OR Active Combat Enemies
    if (this.state.combat) {
      for (const e of this.state.combat.enemies) {
        if (!e.alive) continue;
        upsert(
          e.id,
          e.spriteKey,
          e.q,
          e.r,
          e.facing,
          e.isBoss ? 116 : 76,
          e.isBoss ? 0xd946ef : 0xef4444,
          { text: `Lv.${e.level} ${e.isBoss ? "BOSS" : ""}`, color: e.isBoss ? 0xf0abfc : 0xfca5a5 },
          e.hp / Math.max(1, e.maxHp),
          e.isBoss ? 0xd946ef : 0xef4444
        );
      }
    } else {
      for (const p of floor.packs) {
        if (p.defeated) continue;
        const diff = getDifficultyLabel(p.level, partyAvgLv, p.isBoss);
        const col = getDifficultyColor(diff);
        const leadSprite =
          p.leadMonsterId === "boss_elder_dragon"
            ? "boss_dragon"
            : p.leadMonsterId === "boss_crypt_warden"
              ? "boss_warden"
              : p.leadMonsterId === "ogre" || p.leadMonsterId === "boss_goblin_warlord"
                ? "enemy_ogre"
                : p.leadMonsterId === "ooze"
                  ? "enemy_ooze"
                  : p.leadMonsterId === "undead_wight"
                    ? "enemy_undead"
                    : p.leadMonsterId === "stone_golem"
                      ? "enemy_golem"
                      : p.leadMonsterId === "blood_cultist"
                        ? "enemy_cultist"
                        : p.leadMonsterId === "skeleton"
                          ? "enemy_skeleton"
                          : "enemy_goblin";
        upsert(
          p.id,
          leadSprite,
          p.q,
          p.r,
          "left",
          p.isBoss ? 116 : 76,
          col,
          { text: `Lv.${p.level} ${diff.toUpperCase()}`, color: col }
        );
      }
    }

    // 4. Party Heroes (up to 3!)
    for (const h of this.state.party) {
      if (!h.alive) continue;
      const isActive = this.state.combat?.activeHeroId === h.id;
      upsert(
        h.id,
        h.spriteKey,
        h.q,
        h.r,
        h.facing,
        78,
        isActive ? 0xfde047 : 0x4ade80,
        { text: `Lv.${h.level} ${h.name}`, color: isActive ? 0xfde047 : 0xede4d3 },
        h.hp / Math.max(1, h.maxHp),
        0x22c55e
      );
    }

    // Remove stale sprites
    for (const [id, c] of [...this.entityNodes.entries()]) {
      if (!activeIds.has(id)) {
        this.entityLayer.removeChild(c);
        this.entityNodes.delete(id);
      }
    }
  }

  private update(dt: number): void {
    this.elapsed += dt;

    // Smooth camera tracking on party leader
    if (this.app && this.state && this.state.party.length > 0) {
      const lead = this.state.party[0];
      const d = this.displayPos.get(lead.id) ?? { q: lead.q, r: lead.r };
      const p = hexToScreen(d.q, d.r, 0);
      const targetX = this.app.screen.width / 2 - p.x * this.camZoom + this.manualPanOffset.x;
      const targetY = this.app.screen.height / 2 - p.y * this.camZoom + 20 + this.manualPanOffset.y;
      this.world.x += (targetX - this.world.x) * Math.min(1, dt * 6);
      this.world.y += (targetY - this.world.y) * Math.min(1, dt * 6);
    }

    if (this.shakeTime > 0) {
      this.shakeTime -= dt;
      const amp = this.shakePower * Math.max(0, this.shakeTime / 0.22);
      this.world.pivot.set((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp);
    } else if (this.world.pivot.x !== 0) {
      this.world.pivot.set(0, 0);
    }

    for (const gl of this.glowNodes) {
      gl.gfx.alpha = 0.85 + Math.sin(this.elapsed * 6 + gl.phase) * 0.14;
    }

    // Smooth movement interpolation & idle breathing
    for (const [id, c] of this.entityNodes) {
      const targetCoord = this.findTargetCoord(id);
      if (!targetCoord) continue;
      const d = this.displayPos.get(id) ?? { ...targetCoord };
      d.q += (targetCoord.q - d.q) * Math.min(1, dt * 10);
      d.r += (targetCoord.r - d.r) * Math.min(1, dt * 10);
      this.displayPos.set(id, d);
      const pt = hexToScreen(d.q, d.r, 0);
      c.position.set(pt.x, pt.y);
      c.zIndex = Math.round(pt.y * 10) + 5;
      const spr = c.getChildByLabel("sprite") as Sprite | null;
      if (spr) spr.y = Math.sin(this.elapsed * 3.1 + id.charCodeAt(0)) * 2;
    }

    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      f.life += dt;
      f.node.y += f.vy * dt;
      f.node.alpha = Math.max(0, 1 - f.life / f.maxLife);
      if (f.life >= f.maxLife) {
        this.vfxLayer.removeChild(f.node);
        f.node.destroy();
        this.floats.splice(i, 1);
      }
    }

    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.life += dt;
      const p = b.life / b.maxLife;
      const r = b.maxR * (0.2 + p * 0.8);
      b.gfx.clear();
      b.gfx.ellipse(0, 0, r, r * HEX_TILT_Y).stroke({ width: 3 * (1 - p), color: b.color, alpha: 1 - p });
      if (b.life >= b.maxLife) {
        this.vfxLayer.removeChild(b.gfx);
        b.gfx.destroy();
        this.bursts.splice(i, 1);
      }
    }

    // Keep unused hexKey imported cleanly
    void hexKey;
  }

  private findTargetCoord(id: string): { q: number; r: number } | null {
    if (!this.state) return null;
    if (id === "soul_pile" && this.state.soulPile) {
      return { q: this.state.soulPile.q, r: this.state.soulPile.r };
    }
    const h = this.state.party.find((p) => p.id === id);
    if (h) return { q: h.q, r: h.r };
    const fl = getCurrentFloor(this.state);
    const n = fl.npcs.find((np) => np.id === id);
    if (n) return { q: n.q, r: n.r };
    if (this.state.combat) {
      const e = this.state.combat.enemies.find((en) => en.id === id);
      if (e) return { q: e.q, r: e.r };
    } else {
      const p = fl.packs.find((pk) => pk.id === id);
      if (p) return { q: p.q, r: p.r };
    }
    return null;
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.app) {
      if (this.wheelHandler && this.app.canvas) {
        this.app.canvas.removeEventListener("wheel", this.wheelHandler);
      }
      this.app.destroy(false, { children: true });
      this.app = null;
    }
  }
}
