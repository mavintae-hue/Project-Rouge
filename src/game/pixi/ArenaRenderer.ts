"use client";

import { Application, Assets, Container, Graphics, Sprite, Text, Texture } from "pixi.js";
import { computeSymmetricFov } from "../rules/fov";
import {
  computeIsoZIndex,
  gridToScreen,
  HALF_H,
  HALF_W,
  LAYER_BIAS,
  screenToGrid,
} from "../rules/iso";
import { computeReachableTiles, findPathAStar, keyOf } from "../rules/pathfinding";
import { getPlayer, isTileWalkable } from "../rules/combat";
import { AbilityDef, Actor, CombatEvent, RunState } from "../rules/types";

const ASSET_MANIFEST: Record<string, string> = {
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

interface FloatingText {
  node: Text;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

interface BurstEffect {
  gfx: Graphics;
  life: number;
  maxLife: number;
  maxRadius: number;
}

interface EmberMote {
  gfx: Graphics;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

export interface ArenaRendererCallbacks {
  onTileClick: (gx: number, gy: number) => void;
  onTileHover?: (gx: number | null, gy: number | null, actor: Actor | null) => void;
}

export class ArenaRenderer {
  private app: Application | null = null;
  private world = new Container();
  private terrainLayer = new Container();
  private overlayLayer = new Container();
  private entityLayer = new Container();
  private vfxLayer = new Container();
  private fogLayer = new Container();
  private ambientLayer = new Container();

  private textures = new Map<string, Texture>();
  private actorContainers = new Map<string, Container>();
  private actorDisplayPos = new Map<string, { gx: number; gy: number }>();
  private actorHitFlash = new Map<string, number>();
  private propGlows: Array<{ gfx: Graphics; phase: number }> = [];
  private floatingTexts: FloatingText[] = [];
  private bursts: BurstEffect[] = [];
  private embers: EmberMote[] = [];

  private state: RunState | null = null;
  private hoveredTile: { gx: number; gy: number } | null = null;
  private shakeTime = 0;
  private shakePower = 0;
  private elapsed = 0;
  private destroyed = false;
  private lastFloorKey = "";

  // Camera pan state
  private isPanning = false;
  private lastPanX = 0;
  private lastPanY = 0;
  private hasCenteredFloor = false;

  private callbacks: ArenaRendererCallbacks;
  private wheelHandler: ((e: WheelEvent) => void) | null = null;

  constructor(callbacks: ArenaRendererCallbacks) {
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
    } catch (err) {
      console.error("[ArenaRenderer] WebGL init failed, retrying auto:", err);
      await app.init({
        resizeTo: host,
        backgroundAlpha: 0,
        antialias: true,
      });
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

    this.entityLayer.sortableChildren = true;
    this.terrainLayer.sortableChildren = true;

    this.world.addChild(
      this.terrainLayer,
      this.overlayLayer,
      this.entityLayer,
      this.fogLayer,
      this.ambientLayer,
      this.vfxLayer
    );
    app.stage.addChild(this.world);

    // Preload all painted Nano Banana assets
    const entries = Object.entries(ASSET_MANIFEST);
    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const tex = await Assets.load<Texture>(url);
          if (tex) this.textures.set(key, tex);
        } catch {
          // Graceful fallback if single asset fails
        }
      })
    );

    if (this.destroyed) {
      app.destroy(true, { children: true });
      return;
    }

    // Single stage pointer handler (isometric-diamond-grid contract)
    app.stage.eventMode = "static";
    app.stage.hitArea = app.screen;

    app.stage.on("pointermove", (e) => {
      if (this.isPanning) {
        const dx = e.global.x - this.lastPanX;
        const dy = e.global.y - this.lastPanY;
        this.world.x += dx;
        this.world.y += dy;
        this.lastPanX = e.global.x;
        this.lastPanY = e.global.y;
        return;
      }
      if (!this.state) return;
      const local = this.world.toLocal(e.global);
      const { gx, gy } = screenToGrid(local.x, local.y);
      const inBounds =
        gx >= 0 && gy >= 0 && gx < this.state.floor.width && gy < this.state.floor.height;
      const changed =
        (this.hoveredTile?.gx ?? -1) !== (inBounds ? gx : -1) ||
        (this.hoveredTile?.gy ?? -1) !== (inBounds ? gy : -1);

      if (changed) {
        this.hoveredTile = inBounds ? { gx, gy } : null;
        const hoveredActor = inBounds
          ? this.state.actors.find((a) => a.alive && a.gx === gx && a.gy === gy) ?? null
          : null;
        this.callbacks.onTileHover?.(
          inBounds ? gx : null,
          inBounds ? gy : null,
          hoveredActor
        );
        this.drawOverlays();
      }
    });

    app.stage.on("pointerdown", (e) => {
      if (e.button === 1 || e.button === 2) {
        this.isPanning = true;
        this.lastPanX = e.global.x;
        this.lastPanY = e.global.y;
      }
    });

    const endPan = () => {
      this.isPanning = false;
    };
    app.stage.on("pointerup", endPan);
    app.stage.on("pointerupoutside", endPan);

    app.stage.on("pointertap", (e) => {
      if (e.button === 2 || e.button === 1) return;
      if (!this.state || this.state.phase !== "playing") return;
      const local = this.world.toLocal(e.global);
      const { gx, gy } = screenToGrid(local.x, local.y);
      if (gx >= 0 && gy >= 0 && gx < this.state.floor.width && gy < this.state.floor.height) {
        this.callbacks.onTileClick(gx, gy);
      }
    });

    // Cursor-centered zoom
    this.wheelHandler = (e: WheelEvent) => {
      e.preventDefault();
      if (!this.app) return;
      const rect = app.canvas.getBoundingClientRect();
      const globalPt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const before = this.world.toLocal(globalPt);
      const zoomFactor = e.deltaY < 0 ? 1.1 : 0.91;
      const nextScale = Math.max(0.62, Math.min(2.0, this.world.scale.x * zoomFactor));
      this.world.scale.set(nextScale);
      const after = this.world.toLocal(globalPt);
      this.world.x += (after.x - before.x) * nextScale;
      this.world.y += (after.y - before.y) * nextScale;
    };
    app.canvas.addEventListener("wheel", this.wheelHandler, { passive: false });

    app.renderer.on("resize", () => {
      if (this.app) {
        this.app.stage.hitArea = this.app.screen;
        if (!this.hasCenteredFloor && this.state) {
          this.centerCamera();
        }
      }
    });

    app.ticker.add((ticker) => {
      this.update(ticker.deltaMS / 1000);
    });

    this.initEmbers();
    if (this.state) {
      this.syncState(this.state);
    }
  }

  private initEmbers(): void {
    this.ambientLayer.removeChildren();
    this.embers = [];
    for (let i = 0; i < 26; i++) {
      const g = new Graphics();
      g.circle(0, 0, 1.5 + Math.random() * 2.2).fill({ color: 0xf5a623, alpha: 0.55 });
      const mote: EmberMote = {
        gfx: g,
        x: (Math.random() - 0.5) * 900,
        y: Math.random() * 480,
        vx: (Math.random() - 0.5) * 18,
        vy: -16 - Math.random() * 26,
        life: Math.random() * 5,
        maxLife: 4 + Math.random() * 4,
      };
      g.position.set(mote.x, mote.y);
      this.ambientLayer.addChild(g);
      this.embers.push(mote);
    }
  }

  public centerCamera(): void {
    if (!this.app || !this.state) return;
    const { width, height } = this.state.floor;
    const mid = gridToScreen((width - 1) / 2, (height - 1) / 2);
    const w = this.app.screen.width;
    const h = this.app.screen.height;
    const fitScale = Math.min(w / (width * 106), h / (height * 66), 1.18);
    const clamped = Math.max(0.68, Math.min(1.25, fitScale));
    this.world.scale.set(clamped);
    this.world.x = w / 2 - mid.sx * clamped;
    this.world.y = h / 2 - mid.sy * clamped + 26;
    this.hasCenteredFloor = true;
  }

  public syncState(state: RunState): void {
    this.state = state;
    if (!this.app) return;

    const floorKey = `${state.runSeed}:${state.floorNumber}`;
    if (floorKey !== this.lastFloorKey) {
      this.lastFloorKey = floorKey;
      this.hasCenteredFloor = false;
      this.rebuildTerrain();
      this.rebuildProps();
      this.actorDisplayPos.clear();
      this.centerCamera();
    }

    this.syncActors();
    this.drawOverlays();
    this.drawFog();
  }

  public playEvents(events: CombatEvent[]): void {
    if (!this.app || !this.state) return;
    for (const ev of events) {
      if (ev.type === "DamageApplied" && ev.targetId) {
        const target = this.state.actors.find((a) => a.id === ev.targetId);
        if (target) {
          this.actorHitFlash.set(target.id, 0.22);
          const pos = gridToScreen(target.gx, target.gy);
          const color = ev.isCrit ? 0xffd166 : ev.amount === 0 ? 0x94a3b8 : 0xf87171;
          const label = ev.amount === 0 ? "IMMUNE" : `-${ev.amount}`;
          this.spawnFloatingText(pos.sx, pos.sy - 68, label, color, ev.isCrit ? 26 : 20);
          this.spawnBurst(pos.sx, pos.sy - 20, ev.damageType === "fire" ? 0xf97316 : 0xef4444, 44);
          if ((ev.amount ?? 0) >= 8 || ev.isCrit) {
            this.triggerShake(ev.isCrit ? 9 : 5, 0.24);
          }
        }
      } else if (ev.type === "HealApplied" && ev.targetId && ev.amount) {
        const target = this.state.actors.find((a) => a.id === ev.targetId);
        if (target) {
          const pos = gridToScreen(target.gx, target.gy);
          this.spawnFloatingText(pos.sx, pos.sy - 72, `+${ev.amount}`, 0x34d399, 22);
          this.spawnBurst(pos.sx, pos.sy - 18, 0x10b981, 48);
        }
      } else if (ev.type === "D20Tested" && ev.isMiss && ev.targetId) {
        const target = this.state.actors.find((a) => a.id === ev.targetId);
        if (target) {
          const pos = gridToScreen(target.gx, target.gy);
          this.spawnFloatingText(pos.sx, pos.sy - 68, "MISS", 0xcbd5e1, 18);
        }
      } else if (ev.type === "LogMessage" && ev.aoeTile) {
        const pos = gridToScreen(ev.aoeTile.gx, ev.aoeTile.gy);
        this.spawnBurst(pos.sx, pos.sy, 0xf59e0b, 120);
        this.triggerShake(10, 0.3);
      }
    }
  }

  private triggerShake(power: number, duration: number): void {
    this.shakePower = Math.max(this.shakePower, power);
    this.shakeTime = Math.max(this.shakeTime, duration);
  }

  private spawnFloatingText(x: number, y: number, text: string, color: number, size: number): void {
    const node = new Text({
      text,
      style: {
        fontFamily: "Georgia, serif",
        fontSize: size,
        fontWeight: "bold",
        fill: color,
        stroke: { color: 0x0b0a0e, width: 4 },
        padding: 4,
      },
    });
    node.anchor.set(0.5);
    node.position.set(x + (Math.random() - 0.5) * 16, y);
    this.vfxLayer.addChild(node);
    this.floatingTexts.push({
      node,
      vx: (Math.random() - 0.5) * 18,
      vy: -56,
      life: 0,
      maxLife: 1.05,
    });
  }

  private spawnBurst(x: number, y: number, color: number, maxRadius: number): void {
    const gfx = new Graphics();
    gfx.position.set(x, y);
    this.vfxLayer.addChild(gfx);
    this.bursts.push({ gfx, life: 0, maxLife: 0.38, maxRadius });
  }

  private rebuildTerrain(): void {
    this.terrainLayer.removeChildren();
    if (!this.state) return;
    const { floor } = this.state;

    // Subtle board drop shadow halo
    const boardShadow = new Graphics();
    const north = gridToScreen(-0.5, -0.5);
    const east = gridToScreen(floor.width - 0.5, -0.5);
    const south = gridToScreen(floor.width - 0.5, floor.height - 0.5);
    const west = gridToScreen(-0.5, floor.height - 0.5);
    boardShadow
      .poly([
        north.sx, north.sy + 26,
        east.sx + 10, east.sy + 26,
        south.sx, south.sy + 36,
        west.sx - 10, west.sy + 26,
      ])
      .fill({ color: 0x040307, alpha: 0.68 });
    this.terrainLayer.addChild(boardShadow);

    for (const tile of floor.tiles) {
      const { sx, sy } = gridToScreen(tile.gx, tile.gy, tile.z);
      const g = new Graphics();
      g.position.set(sx, sy);
      g.zIndex = computeIsoZIndex(tile.gx, tile.gy, tile.z, LAYER_BIAS.FLOOR_PROP);

      const isChecker = (tile.gx + tile.gy) % 2 === 0;
      let topColor = isChecker ? 0x262933 : 0x20232c;
      if (floor.isBossFloor) topColor = isChecker ? 0x2a1f24 : 0x22191e;
      if (floor.isShrineFloor) topColor = isChecker ? 0x282b33 : 0x22252d;
      if (tile.kind === "rune") topColor = 0x322b23;
      if (tile.kind === "hazard") topColor = 0x2f1d1d;

      const skirtDepth = 18;
      // Left stone skirt
      g.poly([-HALF_W, 0, 0, HALF_H, 0, HALF_H + skirtDepth, -HALF_W, skirtDepth]).fill({
        color: 0x13151b,
      });
      // Right stone skirt
      g.poly([0, HALF_H, HALF_W, 0, HALF_W, skirtDepth, 0, HALF_H + skirtDepth]).fill({
        color: 0x0d0f14,
      });

      // Top diamond slab
      g.poly([0, -HALF_H, HALF_W, 0, 0, HALF_H, -HALF_W, 0])
        .fill({ color: topColor })
        .stroke({ width: 1.2, color: tile.kind === "rune" ? 0x8f6b2e : 0x373c4a, alpha: 0.9 });

      // Inner bevel highlight for painterly stone feel
      g.poly([0, -HALF_H + 3, HALF_W - 6, 0, 0, HALF_H - 3, -HALF_W + 6, 0]).stroke({
        width: 1,
        color: 0xffffff,
        alpha: 0.05,
      });

      if (tile.kind === "cracked") {
        g.moveTo(-14, -2).lineTo(-2, 4).lineTo(12, -3).stroke({ width: 1.2, color: 0x0b0c10, alpha: 0.65 });
      }
      if (tile.kind === "rune") {
        g.poly([0, -HALF_H + 8, HALF_W - 16, 0, 0, HALF_H - 8, -HALF_W + 16, 0]).stroke({
          width: 1.5,
          color: 0xd9a13b,
          alpha: 0.68,
        });
      }
      if (tile.kind === "hazard") {
        g.moveTo(-16, 2).lineTo(-4, -5).lineTo(14, 3).stroke({ width: 2, color: 0xd94826, alpha: 0.72 });
        g.circle(0, 0, 5).fill({ color: 0xf97316, alpha: 0.25 });
      }

      this.terrainLayer.addChild(g);
    }
  }

  private rebuildProps(): void {
    // Clear existing props (keep actor containers)
    for (const child of [...this.entityLayer.children]) {
      if (![...this.actorContainers.values()].includes(child as Container)) {
        this.entityLayer.removeChild(child);
      }
    }
    this.propGlows = [];
    if (!this.state) return;

    for (const tile of this.state.floor.tiles) {
      if (tile.kind !== "pillar" && tile.kind !== "brazier" && tile.kind !== "shrine") continue;
      const { sx, sy } = gridToScreen(tile.gx, tile.gy, tile.z);
      const wrap = new Container();
      wrap.position.set(sx, sy);
      wrap.zIndex = computeIsoZIndex(tile.gx, tile.gy, tile.z, LAYER_BIAS.WALL_PILLAR);

      // Ground contact shadow
      const shadow = new Graphics();
      shadow.ellipse(0, 4, tile.kind === "shrine" ? 34 : 22, 11).fill({ color: 0x000000, alpha: 0.55 });
      wrap.addChild(shadow);

      if (tile.kind === "brazier" || tile.kind === "shrine") {
        const glow = new Graphics();
        const color = tile.kind === "brazier" ? 0xf59e0b : 0xfbbf24;
        glow.circle(0, -40, tile.kind === "brazier" ? 68 : 82).fill({ color, alpha: 0.14 });
        glow.circle(0, -40, tile.kind === "brazier" ? 34 : 42).fill({ color, alpha: 0.16 });
        glow.blendMode = "add";
        wrap.addChild(glow);
        this.propGlows.push({ gfx: glow, phase: tile.gx * 1.7 + tile.gy * 2.3 });
      }

      const key =
        tile.kind === "pillar"
          ? "prop_pillar"
          : tile.kind === "brazier"
            ? "prop_brazier"
            : "prop_shrine";
      const tex = this.textures.get(key);
      if (tex) {
        const spr = new Sprite(tex);
        spr.anchor.set(0.5, 0.92);
        const targetH = tile.kind === "pillar" ? 124 : tile.kind === "shrine" ? 104 : 84;
        const scale = targetH / tex.height;
        spr.scale.set(scale);
        wrap.addChild(spr);
      }

      this.entityLayer.addChild(wrap);
    }
  }

  private syncActors(): void {
    if (!this.state) return;
    const aliveIds = new Set(this.state.actors.filter((a) => a.alive).map((a) => a.id));

    for (const [id, c] of [...this.actorContainers.entries()]) {
      if (!aliveIds.has(id)) {
        this.entityLayer.removeChild(c);
        this.actorContainers.delete(id);
      }
    }

    for (const actor of this.state.actors) {
      if (!actor.alive) continue;
      let wrap = this.actorContainers.get(actor.id);
      if (!wrap) {
        wrap = this.createActorContainer(actor);
        this.actorContainers.set(actor.id, wrap);
        this.entityLayer.addChild(wrap);
        this.actorDisplayPos.set(actor.id, { gx: actor.gx, gy: actor.gy });
      }

      // Update facing & HP bar
      const spr = wrap.getChildByLabel("sprite") as Sprite | null;
      if (spr) {
        const baseScale = (actor.isBoss ? 122 : 90) / (spr.texture.height || 1);
        spr.scale.set(actor.facing === "left" ? -baseScale : baseScale, baseScale);
      }

      // Rebuild compact overhead HP bar
      const oldBar = wrap.getChildByLabel("hpBar");
      if (oldBar) wrap.removeChild(oldBar);
      const bar = new Container();
      bar.label = "hpBar";
      const bw = actor.isBoss ? 68 : 44;
      const bh = 6;
      const ratio = Math.max(0, Math.min(1, actor.hp / Math.max(1, actor.maxHp)));
      const yOff = actor.isBoss ? -118 : -88;

      const bg = new Graphics();
      bg.roundRect(-bw / 2 - 1, yOff - 1, bw + 2, bh + 2, 2).fill({ color: 0x09080c, alpha: 0.9 });
      const fillColor = actor.team === "player" ? 0x22c55e : actor.isBoss ? 0xf59e0b : 0xef4444;
      bg.roundRect(-bw / 2, yOff, bw * ratio, bh, 2).fill({ color: fillColor });
      if (actor.tempHp > 0) {
        const tRatio = Math.min(1, actor.tempHp / Math.max(1, actor.maxHp));
        bg.roundRect(-bw / 2, yOff, bw * tRatio, 2, 1).fill({ color: 0x38bdf8 });
      }
      bar.addChild(bg);

      // Enemy telegraphed intent pill
      if (actor.team === "enemy" && actor.intent) {
        const intentColor =
          actor.intent.kind === "aoe_windup"
            ? 0xf59e0b
            : actor.intent.kind === "attack"
              ? 0xf87171
              : 0xe2e8f0;
        const txt = new Text({
          text: actor.intent.kind === "aoe_windup" ? "⚠ AoE" : `⚔ ${actor.intent.damageHint}`,
          style: {
            fontFamily: "system-ui, sans-serif",
            fontSize: 10,
            fontWeight: "bold",
            fill: intentColor,
            stroke: { color: 0x09080c, width: 3 },
            padding: 2,
          },
        });
        txt.anchor.set(0.5, 1);
        txt.position.set(0, yOff - 4);
        bar.addChild(txt);
      }
      wrap.addChild(bar);
    }
  }

  private createActorContainer(actor: Actor): Container {
    const wrap = new Container();

    // Grounded contact shadow & active unit ring
    const base = new Graphics();
    base.label = "shadow";
    if (actor.team === "player") {
      base.ellipse(0, 4, 28, 13).stroke({ width: 2.2, color: 0xf5b942, alpha: 0.78 });
    } else if (actor.isBoss) {
      base.ellipse(0, 6, 36, 16).stroke({ width: 2.5, color: 0xef4444, alpha: 0.75 });
    }
    base.ellipse(0, 4, actor.isBoss ? 30 : 22, actor.isBoss ? 13 : 10).fill({
      color: 0x000000,
      alpha: 0.58,
    });
    wrap.addChild(base);

    const tex = this.textures.get(actor.spriteKey);
    if (tex) {
      const spr = new Sprite(tex);
      spr.label = "sprite";
      spr.anchor.set(0.5, 0.9);
      const scale = (actor.isBoss ? 122 : 90) / tex.height;
      spr.scale.set(actor.facing === "left" ? -scale : scale, scale);
      wrap.addChild(spr);
    }

    return wrap;
  }

  private drawOverlays(): void {
    this.overlayLayer.removeChildren();
    if (!this.state || this.state.phase !== "playing") return;

    const player = getPlayer(this.state);
    const selectedAbility: AbilityDef | undefined = player.abilities.find(
      (a) => a.id === this.state!.selectedAbilityId
    );
    const g = new Graphics();

    const drawDiamond = (
      gx: number,
      gy: number,
      fillColor: number,
      fillAlpha: number,
      strokeColor: number,
      strokeAlpha = 0.85,
      strokeWidth = 1.6
    ) => {
      const { sx, sy } = gridToScreen(gx, gy);
      g.poly([sx, sy - HALF_H + 2, sx + HALF_W - 4, sy, sx, sy + HALF_H - 2, sx - HALF_W + 4, sy])
        .fill({ color: fillColor, alpha: fillAlpha })
        .stroke({ width: strokeWidth, color: strokeColor, alpha: strokeAlpha });
    };

    // Draw reachable movement tiles when player has movement left
    if (player.budget.movementRemainingFt >= 5 && !selectedAbility?.teleport) {
      const reachable = computeReachableTiles(
        { gx: player.gx, gy: player.gy },
        player.budget.movementRemainingFt,
        {
          width: this.state.floor.width,
          height: this.state.floor.height,
          isWalkable: (x, y) => isTileWalkable(this.state!, x, y, player.id),
          getMoveCost: (x, y) => {
            const t = this.state!.floor.tiles.find((tt) => tt.gx === x && tt.gy === y);
            return t?.difficult ? 10 : 5;
          },
        }
      );
      for (const k of reachable.keys()) {
        const [rx, ry] = k.split(",").map(Number);
        drawDiamond(rx, ry, 0x3b82f6, 0.14, 0x60a5fa, 0.42, 1);
      }
    }

    // Highlight attackable enemies or AoE range
    if (selectedAbility && selectedAbility.rangeTiles > 0) {
      for (const tile of this.state.floor.tiles) {
        const d = Math.max(Math.abs(tile.gx - player.gx), Math.abs(tile.gy - player.gy));
        if (d <= selectedAbility.rangeTiles && d > 0) {
          const foe = this.state.actors.find(
            (a) => a.alive && a.team === "enemy" && a.gx === tile.gx && a.gy === tile.gy
          );
          if (foe) {
            drawDiamond(tile.gx, tile.gy, 0xef4444, 0.28, 0xf87171, 0.92, 2.2);
          } else if (selectedAbility.targetType === "tile_aoe") {
            drawDiamond(tile.gx, tile.gy, 0xf59e0b, 0.08, 0xfbbf24, 0.25, 1);
          }
        }
      }
    }

    // Hover preview: AoE blast diamond OR A* movement path preview
    if (this.hoveredTile) {
      const { gx, gy } = this.hoveredTile;
      const dist = Math.max(Math.abs(gx - player.gx), Math.abs(gy - player.gy));

      if (selectedAbility?.targetType === "tile_aoe" && dist <= selectedAbility.rangeTiles) {
        const rad = selectedAbility.aoeRadius ?? 0;
        for (const tile of this.state.floor.tiles) {
          if (Math.max(Math.abs(tile.gx - gx), Math.abs(tile.gy - gy)) <= rad) {
            drawDiamond(tile.gx, tile.gy, 0xf59e0b, 0.34, 0xfde68a, 0.95, 2);
          }
        }
      } else {
        drawDiamond(gx, gy, 0xf5b942, 0.18, 0xfde68a, 0.9, 2);
        const isEnemyTile = this.state.actors.some(
          (a) => a.alive && a.team === "enemy" && a.gx === gx && a.gy === gy
        );
        if (!isEnemyTile && isTileWalkable(this.state, gx, gy, player.id)) {
          const path = findPathAStar(
            { gx: player.gx, gy: player.gy },
            { gx, gy },
            {
              width: this.state.floor.width,
              height: this.state.floor.height,
              isWalkable: (x, y) => isTileWalkable(this.state!, x, y, player.id),
            }
          );
          if (path && path.length > 0) {
            const p0 = gridToScreen(player.gx, player.gy);
            g.moveTo(p0.sx, p0.sy);
            for (const step of path) {
              const p = gridToScreen(step.gx, step.gy);
              g.lineTo(p.sx, p.sy);
            }
            g.stroke({ width: 2.5, color: 0xfde68a, alpha: 0.72 });
          }
        }
      }
    }

    this.overlayLayer.addChild(g);
  }

  private drawFog(): void {
    this.fogLayer.removeChildren();
    if (!this.state) return;
    const player = getPlayer(this.state);
    const { floor } = this.state;

    const opaqueSet = new Set(floor.tiles.filter((t) => t.opaque).map((t) => keyOf(t.gx, t.gy)));
    const vis = computeSymmetricFov(
      floor.width,
      floor.height,
      player.gx,
      player.gy,
      8,
      (x, y) => opaqueSet.has(keyOf(x, y))
    );

    const g = new Graphics();
    for (const tile of floor.tiles) {
      if (vis.has(keyOf(tile.gx, tile.gy))) continue;
      const { sx, sy } = gridToScreen(tile.gx, tile.gy, tile.z);
      g.poly([sx, sy - HALF_H, sx + HALF_W, sy, sx, sy + HALF_H, sx - HALF_W, sy]).fill({
        color: 0x07070b,
        alpha: 0.34,
      });
    }
    this.fogLayer.addChild(g);
  }

  private update(dt: number): void {
    this.elapsed += dt;

    // Gentle camera shake
    if (this.shakeTime > 0) {
      this.shakeTime -= dt;
      const amp = this.shakePower * Math.max(0, this.shakeTime / 0.25);
      this.world.pivot.set((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp);
    } else if (this.world.pivot.x !== 0 || this.world.pivot.y !== 0) {
      this.world.pivot.set(0, 0);
    }

    // Flickering warm brazier/shrine lights
    for (const p of this.propGlows) {
      const flicker = 0.86 + Math.sin(this.elapsed * 6.5 + p.phase) * 0.1 + Math.sin(this.elapsed * 13 + p.phase) * 0.04;
      p.gfx.alpha = flicker;
      p.gfx.scale.set(0.96 + flicker * 0.06);
    }

    // Smooth actor interpolation, idle breathing & hit-flash
    if (this.state) {
      for (const actor of this.state.actors) {
        if (!actor.alive) continue;
        const wrap = this.actorContainers.get(actor.id);
        if (!wrap) continue;

        const disp = this.actorDisplayPos.get(actor.id) ?? { gx: actor.gx, gy: actor.gy };
        disp.gx += (actor.gx - disp.gx) * Math.min(1, dt * 11);
        disp.gy += (actor.gy - disp.gy) * Math.min(1, dt * 11);
        this.actorDisplayPos.set(actor.id, disp);

        const pos = gridToScreen(disp.gx, disp.gy);
        wrap.position.set(pos.sx, pos.sy);
        wrap.zIndex = computeIsoZIndex(disp.gx, disp.gy, 0, LAYER_BIAS.ACTOR);

        const spr = wrap.getChildByLabel("sprite") as Sprite | null;
        if (spr) {
          const phase = actor.id.charCodeAt(0) * 0.7;
          spr.y = Math.sin(this.elapsed * 3.1 + phase) * 2.1;

          const flash = this.actorHitFlash.get(actor.id) ?? 0;
          if (flash > 0) {
            this.actorHitFlash.set(actor.id, Math.max(0, flash - dt));
            spr.tint = 0xffb4b4;
          } else {
            spr.tint = 0xffffff;
          }
        }
      }
    }

    // Floating damage numbers
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life += dt;
      ft.node.x += ft.vx * dt;
      ft.node.y += ft.vy * dt;
      ft.vy += 42 * dt;
      ft.node.alpha = Math.max(0, 1 - ft.life / ft.maxLife);
      if (ft.life >= ft.maxLife) {
        this.vfxLayer.removeChild(ft.node);
        ft.node.destroy();
        this.floatingTexts.splice(i, 1);
      }
    }

    // Expanding impact bursts
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.life += dt;
      const p = b.life / b.maxLife;
      const r = b.maxRadius * (0.25 + p * 0.75);
      b.gfx.clear();
      b.gfx.ellipse(0, 0, r, r * 0.5).stroke({ width: 3 * (1 - p), color: 0xfde68a, alpha: (1 - p) * 0.85 });
      if (b.life >= b.maxLife) {
        this.vfxLayer.removeChild(b.gfx);
        b.gfx.destroy();
        this.bursts.splice(i, 1);
      }
    }

    // Drifting ambient embers
    for (const m of this.embers) {
      m.life += dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.life >= m.maxLife) {
        m.life = 0;
        m.x = (Math.random() - 0.5) * 900;
        m.y = 420 + Math.random() * 140;
      }
      const fade = Math.sin((m.life / m.maxLife) * Math.PI);
      m.gfx.position.set(m.x, m.y);
      m.gfx.alpha = fade * 0.65;
    }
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
