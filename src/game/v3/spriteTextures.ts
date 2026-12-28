"use client";

import { Assets, Texture } from "pixi.js";

export const PAINTED_ASSET_URLS: Record<string, string> = {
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

let cachedTextures: Map<string, Texture> | null = null;

function makeCanvasTex(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): Texture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  draw(ctx);
  return Texture.from(c);
}

function drawHumanoid(
  ctx: CanvasRenderingContext2D,
  cloak: string,
  armor: string,
  accent: string,
  weapon: "mace" | "bow" | "shield" | "staff" | "banner"
) {
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#120e0b";
  ctx.fillStyle = cloak;
  ctx.beginPath();
  ctx.moveTo(42, 46);
  ctx.quadraticCurveTo(22, 108, 34, 134);
  ctx.lineTo(94, 134);
  ctx.quadraticCurveTo(106, 98, 86, 46);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = armor;
  ctx.beginPath();
  ctx.roundRect(42, 52, 44, 54, 12);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.fillRect(58, 54, 12, 52);

  ctx.fillStyle = "#2b211a";
  ctx.fillRect(46, 106, 14, 30);
  ctx.strokeRect(46, 106, 14, 30);
  ctx.fillRect(68, 106, 14, 30);
  ctx.strokeRect(68, 106, 14, 30);

  ctx.fillStyle = cloak;
  ctx.beginPath();
  ctx.arc(64, 34, 21, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#d9b491";
  ctx.beginPath();
  ctx.arc(66, 36, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.fillRect(66, 33, 4, 3);
  ctx.fillRect(72, 33, 4, 3);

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
  } else {
    ctx.strokeStyle = "#6e4e2e";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(96, 134);
    ctx.lineTo(98, 28);
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(98, 26, 8, 0, Math.PI * 2);
    ctx.fill();
  }
}

export async function loadAllGameTextures(): Promise<Map<string, Texture>> {
  if (cachedTextures) return cachedTextures;
  const map = new Map<string, Texture>();

  await Promise.all(
    Object.entries(PAINTED_ASSET_URLS).map(async ([k, url]) => {
      try {
        const tex = await Assets.load<Texture>(url);
        if (tex) map.set(k, tex);
      } catch {
        // Ignore single missing asset
      }
    })
  );

  map.set("hero_cleric", makeCanvasTex(128, 144, (ctx) => drawHumanoid(ctx, "#d8ccb8", "#ebe1cf", "#f5c76b", "mace")));
  map.set("hero_ranger", makeCanvasTex(128, 144, (ctx) => drawHumanoid(ctx, "#234731", "#3a2f24", "#4ade80", "bow")));
  map.set("hero_paladin", makeCanvasTex(128, 144, (ctx) => drawHumanoid(ctx, "#1f3554", "#94a3b8", "#60a5fa", "shield")));
  map.set("npc_recruiter", makeCanvasTex(128, 144, (ctx) => drawHumanoid(ctx, "#542a26", "#423730", "#f59e0b", "banner")));
  map.set("npc_quest", makeCanvasTex(128, 144, (ctx) => drawHumanoid(ctx, "#3d2f52", "#2e2838", "#e5c17b", "staff")));
  map.set("enemy_undead", makeCanvasTex(128, 148, (ctx) => drawHumanoid(ctx, "#1e293b", "#334155", "#38bdf8", "mace")));

  map.set(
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
      ctx.fillStyle = "rgba(220,252,231,0.58)";
      ctx.beginPath();
      ctx.arc(44, 44, 8, 0, Math.PI * 2);
      ctx.arc(72, 58, 5, 0, Math.PI * 2);
      ctx.fill();
    })
  );

  map.set(
    "enemy_ogre",
    makeCanvasTex(150, 160, (ctx) => {
      ctx.strokeStyle = "#140e0a";
      ctx.lineWidth = 5;
      ctx.fillStyle = "#5f6e49";
      ctx.beginPath();
      ctx.roundRect(30, 42, 90, 88, 28);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#3f2e21";
      ctx.fillRect(38, 104, 74, 30);
      ctx.strokeRect(38, 104, 74, 30);
      ctx.fillStyle = "#6c7c52";
      ctx.beginPath();
      ctx.arc(75, 34, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#f5f5dc";
      ctx.fillRect(62, 42, 6, 10);
      ctx.fillRect(82, 42, 6, 10);
      ctx.fillStyle = "#f59e0b";
      ctx.fillRect(64, 28, 6, 5);
      ctx.fillRect(80, 28, 6, 5);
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

  map.set(
    "boss_dragon",
    makeCanvasTex(240, 200, (ctx) => {
      ctx.strokeStyle = "#1a0808";
      ctx.lineWidth = 5;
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
      const g = ctx.createRadialGradient(120, 110, 10, 120, 122, 72);
      g.addColorStop(0, "#f59e0b");
      g.addColorStop(0.35, "#dc2626");
      g.addColorStop(1, "#450a0a");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(120, 122, 54, 48, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#b91c1c";
      ctx.beginPath();
      ctx.roundRect(96, 44, 48, 52, 16);
      ctx.fill();
      ctx.stroke();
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
      ctx.fillStyle = "#fde047";
      ctx.beginPath();
      ctx.arc(108, 66, 5, 0, Math.PI * 2);
      ctx.arc(132, 66, 5, 0, Math.PI * 2);
      ctx.fill();
    })
  );

  cachedTextures = map;
  return map;
}
