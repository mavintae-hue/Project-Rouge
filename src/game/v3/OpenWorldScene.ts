"use client";

import { Application, Container, Graphics, Sprite, Text, Texture } from "pixi.js";
import { getDifficultyColor, getDifficultyLabel } from "../v2/monsters";
import { clampWorldPos, getFloor, getPartyAvgLv, V3WorldState } from "./engine";
import { loadAllGameTextures } from "./spriteTextures";
import { OpenWorldFloor, WORLD_H, WORLD_W, WorldPack } from "./worldData";

export interface OpenWorldCallbacks {
  onMoveUpdate: (x: number, y: number, facing: "left" | "right", trail: Array<{ x: number; y: number; facing: "left" | "right" }>, inWild: boolean, distMoved: number) => void;
  onTriggerPack: (pack: WorldPack) => void;
  onOpenBonfire: () => void;
  onOpenNpc: (npcId: string) => void;
  onOpenChest: (chestId: string) => void;
  onTryGate: () => void;
  onReclaimSoul: () => void;
}

/**
 * Pure FREE-ROAMING Octopath Traveler / Pokemon HD-2D painted overworld renderer.
 * ZERO hexagons, ZERO grid snapping! Smooth continuous running with trailing 3-hero party chain.
 */
export class OpenWorldScene {
  private app: Application | null = null;
  private world = new Container();
  private groundLayer = new Container();
  private entityLayer = new Container();
  private atmosphereLayer = new Container();
  private textures = new Map<string, Texture>();

  private state: V3WorldState | null = null;
  private keys = new Set<string>();
  private clickGoal: { x: number; y: number } | null = null;
  private leader = { x: 240, y: 470, facing: "right" as "left" | "right" };
  private trail: Array<{ x: number; y: number; facing: "left" | "right" }> = [];
  private heroNodes: Container[] = [];
  private entityNodes = new Map<string, Container>();
  private glowNodes: Array<{ gfx: Graphics; phase: number }> = [];
  private trees: Array<{ node: Graphics; phase: number }> = [];
  private motes: Array<{ gfx: Graphics; x: number; y: number; vx: number; vy: number; phase: number }> = [];

  private builtFloor = -1;
  private elapsed = 0;
  private syncTimer = 0;
  private destroyed = false;
  private interactLock = 0;
  private callbacks: OpenWorldCallbacks;

  constructor(callbacks: OpenWorldCallbacks) {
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

    this.entityLayer.sortableChildren = true;
    this.world.addChild(this.groundLayer, this.entityLayer, this.atmosphereLayer);
    app.stage.addChild(this.world);

    this.textures = await loadAllGameTextures();
    if (this.destroyed) {
      app.destroy(false, { children: true });
      return;
    }

    // Keyboard listeners for continuous smooth running!
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);

    // Click anywhere on open world to walk smoothly or interact directly!
    app.stage.eventMode = "static";
    app.stage.hitArea = app.screen;
    app.stage.on("pointertap", (e) => {
      if (!this.state || this.state.modal) return;
      const local = this.world.toLocal(e.global);
      const fl = getFloor(this.state);

      // Direct click on Bonfire / NPC / Chest / Gate if nearby or walk right to it
      if (Math.hypot(local.x - fl.bonfire.x, local.y - fl.bonfire.y) < 56) {
        if (Math.hypot(this.leader.x - fl.bonfire.x, this.leader.y - fl.bonfire.y) < 120) {
          this.callbacks.onOpenBonfire();
          return;
        }
      }
      for (const npc of fl.npcs) {
        if (Math.hypot(local.x - npc.x, local.y - npc.y) < 48) {
          if (Math.hypot(this.leader.x - npc.x, this.leader.y - npc.y) < 125) {
            this.callbacks.onOpenNpc(npc.id);
            return;
          }
        }
      }
      this.clickGoal = clampWorldPos(local.x, local.y);
    });

    app.renderer.on("resize", () => {
      if (this.app) this.app.stage.hitArea = this.app.screen;
    });

    app.ticker.add((t) => this.update(Math.min(0.05, t.deltaMS / 1000)));
    if (this.state) this.syncState(this.state);
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
      this.keys.add(k);
      this.clickGoal = null;
    } else if (k === "e" && this.state && !this.state.modal) {
      const fl = getFloor(this.state);
      if (Math.hypot(this.leader.x - fl.bonfire.x, this.leader.y - fl.bonfire.y) < 95) {
        this.callbacks.onOpenBonfire();
      }
      for (const npc of fl.npcs) {
        if (Math.hypot(this.leader.x - npc.x, this.leader.y - npc.y) < 95) {
          this.callbacks.onOpenNpc(npc.id);
        }
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase());
  };

  public syncState(state: V3WorldState): void {
    this.state = state;
    if (!this.app) return;

    if (this.builtFloor !== state.floorNumber) {
      this.builtFloor = state.floorNumber;
      this.leader = { ...state.leaderPos };
      this.trail = state.trailHistory.map((p) => ({ ...p }));
      this.clickGoal = null;
      this.buildFloorEnvironment(getFloor(state));
    }

    // Keep leader in sync if Bonfire respawn warped player
    if (Math.hypot(this.leader.x - state.leaderPos.x, this.leader.y - state.leaderPos.y) > 120) {
      this.leader = { ...state.leaderPos };
      this.trail = state.trailHistory.map((p) => ({ ...p }));
      this.clickGoal = null;
    }

    this.syncDynamicEntities(state);
  }

  private buildFloorEnvironment(floor: OpenWorldFloor): void {
    this.groundLayer.removeChildren();
    this.atmosphereLayer.removeChildren();
    this.entityLayer.removeChildren();
    this.entityNodes.clear();
    this.heroNodes = [];
    this.glowNodes = [];
    this.trees = [];
    this.motes = [];

    // 1. Lush painted biome ground canvas (zero grid lines, zero hexagons!)
    const c = document.createElement("canvas");
    c.width = WORLD_W;
    c.height = WORLD_H;
    const ctx = c.getContext("2d")!;

    if (floor.biome === "wilds") {
      const grad = ctx.createRadialGradient(WORLD_W * 0.48, WORLD_H * 0.45, 80, WORLD_W * 0.5, WORLD_H * 0.5, WORLD_W * 0.65);
      grad.addColorStop(0, "#4b693c");
      grad.addColorStop(0.55, "#31492c");
      grad.addColorStop(1, "#182618");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, WORLD_W, WORLD_H);

      // Soft painterly grass patches & dappled sunlight
      for (let i = 0; i < 160; i++) {
        const px = ((i * 211) % WORLD_W);
        const py = ((i * 157) % WORLD_H);
        const rad = 26 + (i % 5) * 14;
        ctx.fillStyle = i % 2 === 0 ? "rgba(116,158,76,0.13)" : "rgba(28,48,24,0.18)";
        ctx.beginPath();
        ctx.ellipse(px, py, rad * 1.4, rad * 0.75, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // Sunlit wildflowers
      for (let i = 0; i < 85; i++) {
        const px = (i * 179 + 60) % (WORLD_W - 120) + 60;
        const py = (i * 97 + 80) % (WORLD_H - 160) + 80;
        ctx.fillStyle = i % 3 === 0 ? "#fde68a" : i % 3 === 1 ? "#f8fafc" : "#fb923c";
        ctx.beginPath();
        ctx.arc(px, py, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (floor.biome === "crypt") {
      const grad = ctx.createRadialGradient(WORLD_W * 0.5, WORLD_H * 0.45, 90, WORLD_W * 0.5, WORLD_H * 0.5, WORLD_W * 0.65);
      grad.addColorStop(0, "#3a384c");
      grad.addColorStop(0.6, "#211f2e");
      grad.addColorStop(1, "#0f0e17");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, WORLD_W, WORLD_H);
      for (let i = 0; i < 120; i++) {
        ctx.fillStyle = i % 2 === 0 ? "rgba(110,115,150,0.08)" : "rgba(12,10,18,0.22)";
        ctx.beginPath();
        ctx.ellipse((i * 193) % WORLD_W, (i * 139) % WORLD_H, 52, 26, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const grad = ctx.createRadialGradient(WORLD_W * 0.65, WORLD_H * 0.48, 80, WORLD_W * 0.5, WORLD_H * 0.5, WORLD_W * 0.7);
      grad.addColorStop(0, "#5c2718");
      grad.addColorStop(0.55, "#2f1b17");
      grad.addColorStop(1, "#120a09");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, WORLD_W, WORLD_H);
      // Glowing magma fissures
      ctx.strokeStyle = "rgba(249,115,22,0.45)";
      ctx.lineWidth = 4;
      for (let i = 0; i < 8; i++) {
        ctx.beginPath();
        ctx.moveTo(200 + i * 170, 90 + (i % 3) * 80);
        ctx.quadraticCurveTo(260 + i * 170, 260, 180 + i * 170, 380);
        ctx.stroke();
      }
    }

    // Winding cobblestone / dirt road!
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const drawRoad = (width: number, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      floor.roadPoints.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
    };
    drawRoad(96, floor.biome === "wilds" ? "#4b3e2c" : floor.biome === "crypt" ? "#1d1b26" : "#1c1311");
    drawRoad(78, floor.biome === "wilds" ? "#7a6648" : floor.biome === "crypt" ? "#3b3a4a" : "#382c28");
    drawRoad(54, floor.biome === "wilds" ? "#927c5a" : floor.biome === "crypt" ? "#49475a" : "#473732");

    const bgSpr = new Sprite(Texture.from(c));
    this.groundLayer.addChild(bgSpr);

    // 2. Wild Encounter Zones (Pokémon-style animated tall grass / crypt mist / ash clouds)
    for (const z of floor.encounterZones) {
      const zg = new Graphics();
      const fill = floor.biome === "wilds" ? 0x1e4d23 : floor.biome === "crypt" ? 0x4c1d95 : 0x7c2d12;
      const stroke = floor.biome === "wilds" ? 0x4ade80 : floor.biome === "crypt" ? 0xc084fc : 0xf97316;
      zg.roundRect(z.x, z.y, z.w, z.h, 38).fill({ color: fill, alpha: 0.42 }).stroke({ width: 2, color: stroke, alpha: 0.35 });

      // Dense grass blades / mist puffs
      const count = 28;
      for (let i = 0; i < count; i++) {
        const bx = z.x + 20 + ((i * 67) % (z.w - 40));
        const by = z.y + 20 + ((i * 43) % (z.h - 40));
        if (floor.biome === "wilds") {
          zg.moveTo(bx - 6, by + 6).lineTo(bx - 9, by - 10).lineTo(bx - 2, by + 2)
            .moveTo(bx, by + 6).lineTo(bx + 1, by - 13).lineTo(bx + 4, by + 4)
            .moveTo(bx + 5, by + 6).lineTo(bx + 10, by - 9).lineTo(bx + 8, by + 6)
            .stroke({ width: 2.2, color: 0x65a30d, alpha: 0.78 });
        } else {
          zg.circle(bx, by, 18).fill({ color: stroke, alpha: 0.14 });
        }
      }
      this.groundLayer.addChild(zg);
    }

    // 3. Static Obstacles (swaying pine trees, gothic pillars, rocks, lava pools)
    for (const ob of floor.obstacles) {
      if (ob.kind === "pine") {
        const wrap = new Container();
        wrap.position.set(ob.x, ob.y);
        wrap.zIndex = ob.y;
        const sh = new Graphics();
        sh.ellipse(0, 6, 36 * (ob.scale ?? 1), 16 * (ob.scale ?? 1)).fill({ color: 0x000000, alpha: 0.42 });
        wrap.addChild(sh);
        const tree = new Graphics();
        const sc = ob.scale ?? 1;
        tree.rect(-6 * sc, -24 * sc, 12 * sc, 28 * sc).fill(0x3f2a1d);
        tree.poly([0, -108 * sc, 38 * sc, -36 * sc, -38 * sc, -36 * sc]).fill(0x1f3d28).stroke({ width: 2, color: 0x0d1c12 });
        tree.poly([0, -82 * sc, 44 * sc, -18 * sc, -44 * sc, -18 * sc]).fill(0x285436).stroke({ width: 2, color: 0x0d1c12 });
        tree.poly([0, -56 * sc, 32 * sc, -8 * sc, -32 * sc, -8 * sc]).fill(0x356942).stroke({ width: 2, color: 0x112416 });
        wrap.addChild(tree);
        this.trees.push({ node: tree, phase: ob.x * 0.02 + ob.y * 0.01 });
        this.entityLayer.addChild(wrap);
      } else if (ob.kind === "pillar") {
        const tex = this.textures.get("prop_pillar");
        const wrap = new Container();
        wrap.position.set(ob.x, ob.y);
        wrap.zIndex = ob.y;
        if (tex) {
          const spr = new Sprite(tex);
          spr.anchor.set(0.5, 0.9);
          spr.scale.set(110 / tex.height);
          wrap.addChild(spr);
        }
        this.entityLayer.addChild(wrap);
      } else if (ob.kind === "lava_pool") {
        const lg = new Graphics();
        lg.ellipse(ob.x, ob.y, ob.r * 1.25, ob.r * 0.85).fill({ color: 0xd9480f, alpha: 0.92 }).stroke({ width: 4, color: 0xfbbf24, alpha: 0.75 });
        lg.ellipse(ob.x, ob.y, ob.r * 0.7, ob.r * 0.45).fill({ color: 0xf59e0b, alpha: 0.8 });
        this.groundLayer.addChild(lg);
      } else {
        const rg = new Graphics();
        rg.ellipse(ob.x, ob.y, ob.r * 1.1, ob.r * 0.75).fill(0x475569).stroke({ width: 2, color: 0x1e293b });
        rg.zIndex = ob.y;
        this.entityLayer.addChild(rg);
      }
    }

    // 4. Bonfire Sanctuary (warm Octopath bloom!)
    const bf = new Container();
    bf.position.set(floor.bonfire.x, floor.bonfire.y);
    bf.zIndex = floor.bonfire.y;
    const glow = new Graphics();
    glow.circle(0, -18, 125).fill({ color: 0xf59e0b, alpha: 0.14 });
    glow.circle(0, -18, 68).fill({ color: 0xfbbf24, alpha: 0.22 });
    glow.blendMode = "add";
    bf.addChild(glow);
    this.glowNodes.push({ gfx: glow, phase: 0 });
    const bTex = this.textures.get("prop_brazier");
    if (bTex) {
      const spr = new Sprite(bTex);
      spr.anchor.set(0.5, 0.88);
      spr.scale.set(84 / bTex.height);
      bf.addChild(spr);
    }
    const bfLbl = new Text({
      text: "🔥 BONFIRE [E]",
      style: { fontFamily: "system-ui, sans-serif", fontSize: 11, fontWeight: "bold", fill: 0xfde68a, stroke: { color: 0x09080c, width: 3 }, padding: 2 },
    });
    bfLbl.anchor.set(0.5, 1);
    bfLbl.position.set(0, -82);
    bf.addChild(bfLbl);
    this.entityLayer.addChild(bf);

    // 5. Atmospheric drifting pollen / mist / embers (Octopath HD-2D feel!)
    const moteColor = floor.biome === "wilds" ? 0xfef08a : floor.biome === "crypt" ? 0xc084fc : 0xfb923c;
    for (let i = 0; i < 36; i++) {
      const g = new Graphics();
      g.circle(0, 0, 2 + Math.random() * 2.5).fill({ color: moteColor, alpha: 0.55 });
      const m = {
        gfx: g,
        x: Math.random() * WORLD_W,
        y: Math.random() * WORLD_H,
        vx: (Math.random() - 0.5) * 18,
        vy: floor.biome === "caldera" ? -28 - Math.random() * 24 : -8 - Math.random() * 14,
        phase: Math.random() * 6,
      };
      g.position.set(m.x, m.y);
      this.atmosphereLayer.addChild(g);
      this.motes.push(m);
    }

    // Soft golden sunbeams for Whispering Wilds!
    if (floor.biome === "wilds") {
      const beam = new Graphics();
      beam.poly([200, 0, 380, 0, 120, WORLD_H, -60, WORLD_H]).fill({ color: 0xfef3c7, alpha: 0.06 });
      beam.poly([760, 0, 960, 0, 680, WORLD_H, 480, WORLD_H]).fill({ color: 0xfef3c7, alpha: 0.05 });
      beam.blendMode = "add";
      this.atmosphereLayer.addChild(beam);
    }
  }

  private syncDynamicEntities(state: V3WorldState): void {
    const fl = getFloor(state);
    const avgLv = getPartyAvgLv(state);
    const activeIds = new Set<string>();

    const upsert = (
      id: string,
      spriteKey: string,
      x: number,
      y: number,
      heightPx: number,
      badge?: { text: string; color: number },
      ringColor?: number,
      tint = 0xffffff
    ) => {
      activeIds.add(id);
      let c = this.entityNodes.get(id);
      if (!c) {
        c = new Container();
        const sh = new Graphics();
        sh.ellipse(0, 4, heightPx * 0.28, heightPx * 0.11).fill({ color: 0x000000, alpha: 0.48 });
        c.addChild(sh);
        const tex = this.textures.get(spriteKey);
        if (tex) {
          const spr = new Sprite(tex);
          spr.label = "sprite";
          spr.anchor.set(0.5, 0.9);
          spr.scale.set(heightPx / (tex.height || 1));
          c.addChild(spr);
        }
        this.entityNodes.set(id, c);
        this.entityLayer.addChild(c);
      }
      c.position.set(x, y);
      c.zIndex = y;
      const spr = c.getChildByLabel("sprite") as Sprite | null;
      if (spr) spr.tint = tint;
      const old = c.getChildByLabel("meta");
      if (old) c.removeChild(old);
      const meta = new Container();
      meta.label = "meta";
      if (ringColor !== undefined) {
        const ring = new Graphics();
        ring.ellipse(0, 4, heightPx * 0.34, heightPx * 0.14).stroke({ width: 2.2, color: ringColor, alpha: 0.85 });
        meta.addChild(ring);
      }
      if (badge) {
        const t = new Text({
          text: badge.text,
          style: { fontFamily: "system-ui, sans-serif", fontSize: 11, fontWeight: "bold", fill: badge.color, stroke: { color: 0x09080c, width: 3 }, padding: 2 },
        });
        t.anchor.set(0.5, 1);
        t.position.set(0, -heightPx - 2);
        meta.addChild(t);
      }
      c.addChild(meta);
    };

    // Boss Gate
    const open = state.bossesDefeated.includes(fl.floor);
    upsert(
      "boss_gate",
      "prop_shrine",
      fl.gate.x,
      fl.gate.y,
      104,
      { text: open ? `▲ ${fl.gate.label}` : "🔒 BOSS SEALED", color: open ? 0x4ade80 : 0xd946ef },
      open ? 0x4ade80 : 0xd946ef,
      open ? 0xffffff : 0xb084cc
    );

    // Soul Pile (corpse run beacon!)
    if (state.soulPile && state.soulPile.floor === fl.floor) {
      upsert("soul_pile", "prop_shrine", state.soulPile.x, state.soulPile.y, 70, { text: "★ SOUL PILE", color: 0x7dd3fc }, 0x38bdf8, 0x93c5fd);
    }

    // Chests
    for (const ch of fl.chests) {
      if (state.openedChests.includes(ch.id)) continue;
      upsert(ch.id, "prop_shrine", ch.x, ch.y, 44, { text: ch.label, color: 0xfde047 }, 0xfbbf24);
    }

    // NPCs
    for (const npc of fl.npcs) {
      const qs = npc.questId ? state.quests[npc.questId]?.status : undefined;
      const badge =
        npc.role === "recruiter"
          ? { text: "ALLY RECRUIT [E]", color: 0x4ade80 }
          : qs === "ready"
            ? { text: "? TURN IN [E]", color: 0xfde047 }
            : qs === "available"
              ? { text: "! QUEST [E]", color: 0xfbbf24 }
              : { text: npc.name, color: 0xe5d9c3 };
      upsert(npc.id, npc.spriteKey, npc.x, npc.y, 76, badge, 0xfbbf24);
    }

    // Fixed Standing Monster Packs with Level & Difficulty Badges!
    for (const p of fl.packs) {
      if (p.defeated) continue;
      const diff = getDifficultyLabel(p.level, avgLv, p.isBoss);
      const col = getDifficultyColor(diff);
      const spKey =
        p.leadMonsterId === "boss_elder_dragon" ? "boss_dragon"
          : p.leadMonsterId === "boss_crypt_warden" ? "boss_warden"
            : p.leadMonsterId === "ogre" || p.leadMonsterId === "boss_goblin_warlord" ? "enemy_ogre"
              : p.leadMonsterId === "ooze" ? "enemy_ooze"
                : p.leadMonsterId === "undead_wight" ? "enemy_undead"
                  : p.leadMonsterId === "stone_golem" ? "enemy_golem"
                    : p.leadMonsterId === "blood_cultist" ? "enemy_cultist"
                      : p.leadMonsterId === "skeleton" ? "enemy_skeleton"
                        : "enemy_goblin";
      upsert(p.id, spKey, p.x, p.y, p.isBoss ? 128 : 80, { text: `Lv.${p.level} ${diff.toUpperCase()}`, color: col }, col);
    }

    // Remove stale dynamic nodes
    for (const [id, c] of [...this.entityNodes.entries()]) {
      if (!activeIds.has(id)) {
        this.entityLayer.removeChild(c);
        this.entityNodes.delete(id);
      }
    }

    // Sync 3-Hero Trailing Party Chain!
    while (this.heroNodes.length > state.party.length) {
      const rem = this.heroNodes.pop()!;
      this.entityLayer.removeChild(rem);
    }
    for (let i = 0; i < state.party.length; i++) {
      const h = state.party[i];
      if (!this.heroNodes[i]) {
        const c = new Container();
        const sh = new Graphics();
        sh.ellipse(0, 4, 24, 10).fill({ color: 0x000000, alpha: 0.48 });
        if (i === 0) sh.ellipse(0, 4, 30, 12).stroke({ width: 2.2, color: 0xfde047, alpha: 0.85 });
        c.addChild(sh);
        const tex = this.textures.get(h.spriteKey);
        if (tex) {
          const spr = new Sprite(tex);
          spr.label = "sprite";
          spr.anchor.set(0.5, 0.9);
          spr.scale.set(84 / (tex.height || 1));
          c.addChild(spr);
        }
        this.heroNodes[i] = c;
        this.entityLayer.addChild(c);
      }
    }
  }

  private update(dt: number): void {
    this.elapsed += dt;
    if (this.interactLock > 0) this.interactLock -= dt;
    if (!this.app || !this.state) return;

    // Gentle tree sway & bonfire flicker
    for (const t of this.trees) {
      t.node.rotation = Math.sin(this.elapsed * 1.4 + t.phase) * 0.025;
    }
    for (const g of this.glowNodes) {
      g.gfx.alpha = 0.86 + Math.sin(this.elapsed * 6.5 + g.phase) * 0.14;
    }
    for (const m of this.motes) {
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.y < 0) m.y = WORLD_H;
      if (m.x < 0) m.x = WORLD_W;
      if (m.x > WORLD_W) m.x = 0;
      m.gfx.position.set(m.x, m.y);
      m.gfx.alpha = 0.35 + Math.sin(this.elapsed * 2 + m.phase) * 0.25;
    }

    // Continuous smooth running if no modal is open!
    let moving = false;
    let distMoved = 0;
    if (!this.state.modal) {
      let vx = 0;
      let vy = 0;
      if (this.keys.has("w") || this.keys.has("arrowup")) vy -= 1;
      if (this.keys.has("s") || this.keys.has("arrowdown")) vy += 1;
      if (this.keys.has("a") || this.keys.has("arrowleft")) vx -= 1;
      if (this.keys.has("d") || this.keys.has("arrowright")) vx += 1;

      if (vx === 0 && vy === 0 && this.clickGoal) {
        const dx = this.clickGoal.x - this.leader.x;
        const dy = this.clickGoal.y - this.leader.y;
        const d = Math.hypot(dx, dy);
        if (d > 8) {
          vx = dx / d;
          vy = dy / d;
        } else {
          this.clickGoal = null;
        }
      }

      if (vx !== 0 || vy !== 0) {
        const mag = Math.hypot(vx, vy);
        vx /= mag;
        vy /= mag;
        const speed = 265;
        const next = clampWorldPos(this.leader.x + vx * speed * dt, this.leader.y + vy * speed * dt);
        const fl = getFloor(this.state);
        const blocked = fl.obstacles.some((ob) => Math.hypot(next.x - ob.x, next.y - ob.y) < ob.r + 18);
        if (!blocked) {
          distMoved = Math.hypot(next.x - this.leader.x, next.y - this.leader.y);
          this.leader.x = next.x;
          this.leader.y = next.y;
          if (vx > 0.1) this.leader.facing = "right";
          else if (vx < -0.1) this.leader.facing = "left";
          this.trail.unshift({ ...this.leader });
          if (this.trail.length > 48) this.trail.pop();
          moving = true;
        }
      }
    }

    // Update 3-hero party sprites smoothly along trailing breadcrumbs!
    for (let i = 0; i < this.heroNodes.length; i++) {
      const node = this.heroNodes[i];
      const idx = Math.min(this.trail.length - 1, i * 11);
      const pos = i === 0 ? this.leader : this.trail[idx] ?? this.leader;
      node.position.set(pos.x, pos.y);
      node.zIndex = pos.y + 1;
      const spr = node.getChildByLabel("sprite") as Sprite | null;
      if (spr) {
        const baseScale = 84 / (spr.texture.height || 1);
        spr.scale.set(pos.facing === "left" ? -baseScale : baseScale, baseScale);
        spr.y = moving ? -Math.abs(Math.sin(this.elapsed * 14 + i * 1.4)) * 7 : Math.sin(this.elapsed * 3 + i) * 2;
      }
    }

    // Smooth camera follow clamped inside world bounds
    const vw = this.app.screen.width;
    const vh = this.app.screen.height;
    const targetX = Math.max(Math.min(0, vw - WORLD_W), Math.min(0, vw / 2 - this.leader.x));
    const targetY = Math.max(Math.min(0, vh - WORLD_H), Math.min(0, vh / 2 - this.leader.y));
    this.world.x += (targetX - this.world.x) * Math.min(1, dt * 7);
    this.world.y += (targetY - this.world.y) * Math.min(1, dt * 7);

    // Check world triggers while roaming
    if (this.interactLock <= 0 && !this.state.modal) {
      const fl = getFloor(this.state);
      // Fixed Monster Packs
      const hitPack = fl.packs.find((p) => !p.defeated && Math.hypot(this.leader.x - p.x, this.leader.y - p.y) < p.aggroRadius);
      if (hitPack) {
        this.interactLock = 0.8;
        this.callbacks.onTriggerPack(hitPack);
        return;
      }
      // Soul Pile
      if (this.state.soulPile && this.state.soulPile.floor === fl.floor) {
        if (Math.hypot(this.leader.x - this.state.soulPile.x, this.leader.y - this.state.soulPile.y) < 52) {
          this.interactLock = 0.8;
          this.callbacks.onReclaimSoul();
        }
      }
      // Chests
      for (const ch of fl.chests) {
        if (!this.state.openedChests.includes(ch.id) && Math.hypot(this.leader.x - ch.x, this.leader.y - ch.y) < 48) {
          this.interactLock = 0.8;
          this.callbacks.onOpenChest(ch.id);
        }
      }
      // Gate
      if (Math.hypot(this.leader.x - fl.gate.x, this.leader.y - fl.gate.y) < 58) {
        this.interactLock = 1.2;
        this.callbacks.onTryGate();
      }
    }

    // Periodic sync of position & wild encounter gauge
    this.syncTimer += dt;
    if (moving && (this.syncTimer > 0.08 || distMoved > 12)) {
      this.syncTimer = 0;
      const fl = getFloor(this.state);
      const inWild = fl.encounterZones.some(
        (z) => this.leader.x >= z.x && this.leader.x <= z.x + z.w && this.leader.y >= z.y && this.leader.y <= z.y + z.h
      );
      this.callbacks.onMoveUpdate(this.leader.x, this.leader.y, this.leader.facing, this.trail.slice(0, 40), inWild, distMoved);
    }
  }

  public destroy(): void {
    this.destroyed = true;
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    if (this.app) {
      this.app.destroy(false, { children: true });
      this.app = null;
    }
  }
}
