"use client";

import { Application, Container, Graphics, Sprite, Text, Texture } from "pixi.js";
import { SPELLS } from "../v2/spells";
import { BATTLE_COLS, BATTLE_ROWS, BattleFxEvent, BattleState } from "./engine";
import { loadAllGameTextures } from "./spriteTextures";

const TILE_W = 104;
const TILE_H = 52;
const HALF_W = TILE_W / 2;
const HALF_H = TILE_H / 2;

function toScreen(gx: number, gy: number) {
  return {
    sx: (gx - gy) * HALF_W,
    sy: (gx + gy) * HALF_H,
  };
}

function toGrid(wx: number, wy: number) {
  const fx = (wx / HALF_W + wy / HALF_H) / 2;
  const fy = (wy / HALF_H - wx / HALF_W) / 2;
  return { gx: Math.round(fx), gy: Math.round(fy) };
}

/**
 * Dedicated Tactical Battlefield Map (triggered when player enters combat from free-roaming open world).
 */
export class BattleFieldScene {
  private app: Application | null = null;
  private world = new Container();
  private terrainLayer = new Container();
  private overlayLayer = new Container();
  private entityLayer = new Container();
  private vfxLayer = new Container();
  private textures = new Map<string, Texture>();

  private state: BattleState | null = null;
  private hovered: { gx: number; gy: number } | null = null;
  private actors = new Map<string, Container>();
  private floats: Array<{ node: Text; vy: number; life: number; maxLife: number }> = [];
  private bursts: Array<{ gfx: Graphics; color: number; maxR: number; life: number; maxLife: number }> = [];
  private shakeTime = 0;
  private shakePower = 0;
  private elapsed = 0;
  private builtBiome = "";
  private destroyed = false;
  private onTileClick: (gx: number, gy: number) => void;

  constructor(onTileClick: (gx: number, gy: number) => void) {
    this.onTileClick = onTileClick;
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

    this.terrainLayer.sortableChildren = true;
    this.entityLayer.sortableChildren = true;
    this.world.addChild(this.terrainLayer, this.overlayLayer, this.entityLayer, this.vfxLayer);
    app.stage.addChild(this.world);

    this.textures = await loadAllGameTextures();
    if (this.destroyed) {
      app.destroy(false, { children: true });
      return;
    }

    app.stage.eventMode = "static";
    app.stage.hitArea = app.screen;

    app.stage.on("pointermove", (e) => {
      const local = this.world.toLocal(e.global);
      const { gx, gy } = toGrid(local.x, local.y);
      const ok = gx >= 0 && gy >= 0 && gx < BATTLE_COLS && gy < BATTLE_ROWS;
      this.hovered = ok ? { gx, gy } : null;
      this.drawOverlays();
    });

    app.stage.on("pointertap", (e) => {
      const local = this.world.toLocal(e.global);
      const { gx, gy } = toGrid(local.x, local.y);
      if (gx >= 0 && gy >= 0 && gx < BATTLE_COLS && gy < BATTLE_ROWS) {
        this.onTileClick(gx, gy);
      }
    });

    app.renderer.on("resize", () => {
      if (this.app) {
        this.app.stage.hitArea = this.app.screen;
        this.center();
      }
    });

    app.ticker.add((t) => this.update(t.deltaMS / 1000));
    if (this.state) this.sync(this.state);
  }

  private center(): void {
    if (!this.app) return;
    const mid = toScreen((BATTLE_COLS - 1) / 2, (BATTLE_ROWS - 1) / 2);
    const scale = Math.min(this.app.screen.width / 960, this.app.screen.height / 540, 1.15);
    this.world.scale.set(Math.max(0.7, scale));
    this.world.x = this.app.screen.width / 2 - mid.sx * this.world.scale.x;
    this.world.y = this.app.screen.height / 2 - mid.sy * this.world.scale.y + 18;
  }

  public sync(battle: BattleState): void {
    this.state = battle;
    if (!this.app) return;
    if (this.builtBiome !== battle.biome) {
      this.builtBiome = battle.biome;
      this.buildTerrain(battle);
      this.center();
    }
    this.syncActors(battle);
    this.drawOverlays();
  }

  public playEvents(events: BattleFxEvent[]): void {
    for (const ev of events) {
      if (ev.gx === undefined || ev.gy === undefined) continue;
      const { sx, sy } = toScreen(ev.gx, ev.gy);
      const t = new Text({
        text: ev.text,
        style: { fontFamily: "Georgia, serif", fontSize: ev.isCrit ? 26 : 20, fontWeight: "bold", fill: ev.color, stroke: { color: 0x09080c, width: 4 }, padding: 4 },
      });
      t.anchor.set(0.5);
      t.position.set(sx, sy - 76);
      this.vfxLayer.addChild(t);
      this.floats.push({ node: t, vy: -52, life: 0, maxLife: 1.1 });
      if (ev.type === "damage" || ev.type === "aoe") {
        const g = new Graphics();
        g.position.set(sx, sy - 16);
        this.vfxLayer.addChild(g);
        this.bursts.push({ gfx: g, color: ev.color, maxR: ev.type === "aoe" ? 110 : 48, life: 0, maxLife: 0.4 });
        this.shakePower = Math.max(this.shakePower, ev.isCrit || ev.type === "aoe" ? 9 : 5);
        this.shakeTime = Math.max(this.shakeTime, 0.22);
      }
    }
  }

  private buildTerrain(battle: BattleState): void {
    this.terrainLayer.removeChildren();
    for (let gy = 0; gy < BATTLE_ROWS; gy++) {
      for (let gx = 0; gx < BATTLE_COLS; gx++) {
        const { sx, sy } = toScreen(gx, gy);
        const g = new Graphics();
        g.position.set(sx, sy);
        g.zIndex = (gx + gy) * 10;
        const even = (gx + gy) % 2 === 0;
        const top =
          battle.biome === "wilds"
            ? even ? 0x3b4f34 : 0x32442c
            : battle.biome === "crypt"
              ? even ? 0x2c2e3b : 0x242632
              : even ? 0x3a2520 : 0x2e1d19;
        const side = battle.biome === "wilds" ? 0x1d2619 : 0x14141c;
        const rim = battle.biome === "wilds" ? 0x5c7a4e : battle.biome === "crypt" ? 0x4b4e63 : 0x7c3e26;
        g.poly([-HALF_W, 0, 0, HALF_H, 0, HALF_H + 18, -HALF_W, 18]).fill(side);
        g.poly([0, HALF_H, HALF_W, 0, HALF_W, 18, 0, HALF_H + 18]).fill(side - 0x050505);
        g.poly([0, -HALF_H, HALF_W, 0, 0, HALF_H, -HALF_W, 0]).fill(top).stroke({ width: 1.4, color: rim, alpha: 0.85 });
        this.terrainLayer.addChild(g);
      }
    }
    // Cover pillars
    for (const p of battle.pillars) {
      const { sx, sy } = toScreen(p.gx, p.gy);
      const tex = this.textures.get("prop_pillar");
      if (tex) {
        const spr = new Sprite(tex);
        spr.anchor.set(0.5, 0.9);
        spr.scale.set(112 / tex.height);
        spr.position.set(sx, sy);
        spr.zIndex = (p.gx + p.gy) * 100 + 50;
        this.entityLayer.addChild(spr);
      }
    }
  }

  private syncActors(battle: BattleState): void {
    const aliveIds = new Set<string>();
    const put = (
      id: string,
      spriteKey: string,
      gx: number,
      gy: number,
      facing: "left" | "right",
      heightPx: number,
      hpRatio: number,
      hpColor: number,
      ringColor?: number,
      label?: string
    ) => {
      aliveIds.add(id);
      let c = this.actors.get(id);
      if (!c) {
        c = new Container();
        const sh = new Graphics();
        sh.ellipse(0, 4, heightPx * 0.28, heightPx * 0.12).fill({ color: 0x000000, alpha: 0.55 });
        c.addChild(sh);
        const tex = this.textures.get(spriteKey);
        if (tex) {
          const spr = new Sprite(tex);
          spr.label = "sprite";
          spr.anchor.set(0.5, 0.9);
          spr.scale.set(heightPx / (tex.height || 1));
          c.addChild(spr);
        }
        this.actors.set(id, c);
        this.entityLayer.addChild(c);
      }
      const { sx, sy } = toScreen(gx, gy);
      c.position.set(sx, sy);
      c.zIndex = (gx + gy) * 100 + 20;
      const spr = c.getChildByLabel("sprite") as Sprite | null;
      if (spr) {
        const sc = heightPx / (spr.texture.height || 1);
        spr.scale.set(facing === "left" ? -sc : sc, sc);
      }
      const old = c.getChildByLabel("meta");
      if (old) c.removeChild(old);
      const m = new Container();
      m.label = "meta";
      if (ringColor !== undefined) {
        const r = new Graphics();
        r.ellipse(0, 4, heightPx * 0.34, heightPx * 0.15).stroke({ width: 2.5, color: ringColor, alpha: 0.85 });
        m.addChild(r);
      }
      const bw = heightPx > 100 ? 66 : 46;
      const bar = new Graphics();
      bar.roundRect(-bw / 2 - 1, -heightPx - 2, bw + 2, 8, 2).fill({ color: 0x09080c, alpha: 0.9 });
      bar.roundRect(-bw / 2, -heightPx - 1, bw * Math.max(0, Math.min(1, hpRatio)), 6, 2).fill(hpColor);
      m.addChild(bar);
      if (label) {
        const t = new Text({
          text: label,
          style: { fontFamily: "system-ui, sans-serif", fontSize: 10, fontWeight: "bold", fill: 0xfde68a, stroke: { color: 0x09080c, width: 3 }, padding: 2 },
        });
        t.anchor.set(0.5, 1);
        t.position.set(0, -heightPx - 4);
        m.addChild(t);
      }
      c.addChild(m);
    };

    for (const h of battle.heroes) {
      if (!h.alive) continue;
      put(h.id, h.spriteKey, h.gx, h.gy, h.facing, 90, h.hp / Math.max(1, h.maxHp), 0x22c55e, battle.activeHeroId === h.id ? 0xfde047 : 0x4ade80, `Lv.${h.level} ${h.name}`);
    }
    for (const e of battle.enemies) {
      if (!e.alive) continue;
      put(e.id, e.spriteKey, e.gx, e.gy, e.facing, e.isBoss ? 128 : 88, e.hp / Math.max(1, e.maxHp), e.isBoss ? 0xd946ef : 0xef4444, e.isBoss ? 0xd946ef : 0xef4444, `Lv.${e.level} ${e.isBoss ? "BOSS" : ""}`);
    }
    for (const [id, c] of [...this.actors.entries()]) {
      if (!aliveIds.has(id)) {
        this.entityLayer.removeChild(c);
        this.actors.delete(id);
      }
    }
  }

  private drawOverlays(): void {
    this.overlayLayer.removeChildren();
    if (!this.state) return;
    const g = new Graphics();
    const drawTile = (gx: number, gy: number, color: number, a: number, strokeA = 0.85) => {
      const { sx, sy } = toScreen(gx, gy);
      g.poly([sx, sy - HALF_H + 2, sx + HALF_W - 4, sy, sx, sy + HALF_H - 2, sx - HALF_W + 4, sy])
        .fill({ color, alpha: a })
        .stroke({ width: 2, color, alpha: strokeA });
    };
    const h = this.state.heroes.find((hh) => hh.id === this.state!.activeHeroId && hh.alive);
    if (h) {
      if (this.state.selectedAction === "move") {
        for (let gy = 0; gy < BATTLE_ROWS; gy++) {
          for (let gx = 0; gx < BATTLE_COLS; gx++) {
            const d = Math.max(Math.abs(gx - h.gx), Math.abs(gy - h.gy));
            if (d > 0 && d <= h.movesLeft && !this.state.pillars.some((p) => p.gx === gx && p.gy === gy)) {
              drawTile(gx, gy, 0x3b82f6, 0.2, 0.55);
            }
          }
        }
      } else if (this.state.selectedAction === "attack") {
        for (const e of this.state.enemies) if (e.alive) drawTile(e.gx, e.gy, 0xef4444, 0.28, 0.9);
      } else if (typeof this.state.selectedAction === "object" && this.hovered) {
        const sp = SPELLS[this.state.selectedAction.spellId];
        if (sp) {
          for (let gy = 0; gy < BATTLE_ROWS; gy++) {
            for (let gx = 0; gx < BATTLE_COLS; gx++) {
              if (Math.max(Math.abs(gx - this.hovered.gx), Math.abs(gy - this.hovered.gy)) <= sp.aoeRadius) {
                drawTile(gx, gy, 0xf59e0b, 0.34, 0.95);
              }
            }
          }
        }
      }
    }
    if (this.hovered) drawTile(this.hovered.gx, this.hovered.gy, 0xfde68a, 0.14, 0.9);
    this.overlayLayer.addChild(g);
  }

  private update(dt: number): void {
    this.elapsed += dt;
    if (this.shakeTime > 0) {
      this.shakeTime -= dt;
      const amp = this.shakePower * Math.max(0, this.shakeTime / 0.22);
      this.world.pivot.set((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp);
    } else if (this.world.pivot.x !== 0) {
      this.world.pivot.set(0, 0);
    }
    for (const c of this.actors.values()) {
      const spr = c.getChildByLabel("sprite") as Sprite | null;
      if (spr) spr.y = Math.sin(this.elapsed * 3.2) * 2.2;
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
      b.gfx.ellipse(0, 0, r, r * 0.5).stroke({ width: 3 * (1 - p), color: b.color, alpha: 1 - p });
      if (b.life >= b.maxLife) {
        this.vfxLayer.removeChild(b.gfx);
        b.gfx.destroy();
        this.bursts.splice(i, 1);
      }
    }
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.app) {
      this.app.destroy(false, { children: true });
      this.app = null;
    }
  }
}
