import { Router } from "express";
import {
  createHmac,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import { z } from "zod";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import rateLimit from "express-rate-limit";
import { rows, transaction, insert } from "../../database/pool";
import { catalogo } from "./planes";
import { HttpError } from "../../shared/errors";
import {
  authenticate,
  tenant,
  requirePermission,
  id,
} from "../../middlewares/auth";
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};
const key = () => {
  const k = process.env.SAAS_PAYPHONE_CONFIG_KEY || "";
  if (!/^[a-f0-9]{64}$/i.test(k))
    return fail(503, "Configure SAAS_PAYPHONE_CONFIG_KEY");
  return Buffer.from(k, "hex");
};
const aad = Buffer.from("nrf:saas:payphone:v1");
function seal(value: string) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(aad);
  const enc = Buffer.concat([c.update(value), c.final()]);
  return [iv, c.getAuthTag(), enc].map((x) => x.toString("base64")).join(".");
}
function open(value: string) {
  const [iv, tag, enc] = value.split(".").map((x) => Buffer.from(x, "base64"));
  const d = createDecipheriv("aes-256-gcm", key(), iv!);
  d.setAAD(aad);
  d.setAuthTag(tag!);
  return Buffer.concat([d.update(enc!), d.final()]).toString();
}
const q = async (
  c: PoolConnection,
  sql: string,
  p: (string | number | null)[] = [],
) => (await c.execute<RowDataPacket[]>(sql, p))[0];
const json = (x: unknown) => (typeof x === "string" ? x : JSON.stringify(x));
const txSchema = z.string().regex(/^SAAS[a-f0-9]{28}$/);
const period = z.enum(["MENSUAL", "ANUAL"]);
const noCache = (
  _req: unknown,
  res: import("express").Response,
  next: import("express").NextFunction,
) => {
  res.set("Cache-Control", "no-store");
  next();
};
export const saasPayphoneAdmin = Router();
saasPayphoneAdmin.use(noCache);

saasPayphoneAdmin.get("/motor", async (_req, res) => {
  const [r] = await rows("SELECT app_id FROM saas_netcom_config WHERE id=1");
  res.json({ ok: true, data: { appId: r?.app_id || "" } });
});
saasPayphoneAdmin.put("/motor", async (req, res) => {
  const b = z
    .object({
      appId: z
        .string()
        .trim()
        .regex(/^[a-z][a-z0-9_-]{2,63}$/),
      token: z
        .string()
        .trim()
        .regex(/^np_[a-f0-9]{64}$/)
        .optional(),
      webhook: z
        .string()
        .trim()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    })
    .strict()
    .safeParse(req.body);
  if (!b.success)
    return fail(
      400,
      "Revise el ID, el token de acceso y el secreto del webhook.",
    );
  const { appId, token, webhook } = b.data;
  await transaction(async (c) => {
    const [old] = await q(
      c,
      "SELECT * FROM saas_netcom_config WHERE id=1 FOR UPDATE",
    );

    if (token || webhook) {
      const [pending] = await q(
        c,
        "SELECT r.tx FROM saas_motor_refs r JOIN saas_payphone_pagos p ON p.client_tx=r.tx WHERE p.estado IN ('PENDIENTE','REVISION') LIMIT 1",
      );
      if (pending)
        return fail(
          409,
          "Concilie los pagos pendientes antes de cambiar credenciales.",
        );
      await c.execute("UPDATE saas_motor_settings SET activo=0 WHERE id=1");
    }
    if (old?.app_id !== appId && (!token || !webhook))
      return fail(400, "Para otra aplicación ingrese ambas credenciales.");
    const protect = (kind: string, value: string) =>
      seal(JSON.stringify({ motor: "netcom", appId, kind, value }));
    const values = [
      appId,
      token ? protect("token", token) : old!.token_enc,
      webhook ? protect("webhook", webhook) : old!.webhook_enc,
    ];
    await c.execute(
      `INSERT INTO saas_netcom_config(id,app_id,token_enc,webhook_enc)
   VALUES(1,?,?,?) ON DUPLICATE KEY UPDATE app_id=?,token_enc=?,webhook_enc=?`,
      [...values, ...values],
    );
  });
  res.json({ ok: true });
});

const scope = () => process.env.NETCOM_SCOPE || "TEST";
function origin() {
  const u = new URL(
    process.env.NETCOM_API_ORIGIN || process.env.NETCOM_PROBE_ORIGIN || "",
  );
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.pathname !== "/" ||
    u.search ||
    u.hash
  )
    throw Error("Origen Netcom inválido");
  return u.origin;
}
saasPayphoneAdmin.get("/", async (_req, res) => {
  const [r] = await rows(
    "SELECT s.*,c.app_id current_app FROM saas_motor_settings s LEFT JOIN saas_netcom_config c ON c.id=s.id WHERE s.id=1",
  );
  res.json({
    ok: true,
    data: {
      activo:
        !!Number(r?.activo) &&
        r?.ambiente === scope() &&
        r?.current_app === r?.app_id,
      iva: Number(r?.iva),
      scope: scope(),
    },
  });
});
saasPayphoneAdmin.put("/", async (req, res) => {
  const b = z
    .object({
      activo: z.boolean(),
      iva: z.number().min(0).max(100).multipleOf(0.01),
    })
    .strict()
    .parse(req.body);
  await transaction(async (c) => {
    const [r] = await q(
      c,
      "SELECT app_id FROM saas_netcom_config WHERE id=1 FOR UPDATE",
    );
    if (b.activo) {
      if (!r || !["TEST", "PRODUCTION"].includes(scope()))
        return fail(409, "Revise el ambiente y las credenciales de Netcom");
      try {
        origin();
        await savedMotor();
      } catch {
        return fail(409, "Revise el origen HTTPS y las credenciales de Netcom");
      }
    }
    await c.execute(
      "UPDATE saas_motor_settings SET activo=?,iva=?,app_id=?,ambiente=? WHERE id=1",
      [+b.activo, b.iva, r?.app_id ?? null, scope()],
    );
    await c.execute(
      "INSERT INTO saas_auditoria(administrador_id,accion,detalle) VALUES(?,?,?)",
      [
        res.locals.actor,
        "netcom.configurar",
        JSON.stringify({ ...b, scope: scope() }),
      ],
    );
  });
  res.json({ ok: true });
});
const safeFields =
  "p.client_tx,p.estado,p.monto_centavos,p.iva_centavos,p.periodicidad,p.provider_id,p.callback_id,p.autorizacion,p.detalle,p.creado_en,p.vence,p.confirmado_en,p.aplicado_en,JSON_UNQUOTE(JSON_EXTRACT(p.plan_snapshot,'$.nombre')) plan";
saasPayphoneAdmin.get("/pagos", async (req, res) => {
  const page = z.coerce
    .number()
    .int()
    .min(1)
    .max(100000)
    .default(1)
    .parse(req.query.pagina);
  const data = await rows(
    `SELECT ${safeFields},e.nombre empresa FROM saas_payphone_pagos p JOIN empresas e ON e.id=p.empresa_id ORDER BY p.creado_en DESC,p.client_tx LIMIT 21 OFFSET ?`,
    [(page - 1) * 20],
  );
  res.json({ ok: true, data: data.slice(0, 20), mas: data.length > 20 });
});
export const saasPayphoneTenant = Router();
saasPayphoneTenant.use(
  noCache,
  authenticate,
  tenant,
  requirePermission("empresa.editar"),
);
saasPayphoneTenant.get("/opciones", async (req, res) => {
  const e = req.ctx!.empresaId;
  const [company] = await rows("SELECT es_demo FROM empresas WHERE id=?", [e]);
  if (Number(company?.es_demo)) {
    res.json({
      ok: true,
      data: {
        es_demo: true,
        activo: false,
        planes: [],
        renovacion: false,
        anual_anticipado: false,
        oferta_anual_actual: null,
        plan_actual: null,
        periodicidad_actual: null,
      },
    });
    return;
  }
  const [cfg] = await rows(
    "SELECT activo,iva FROM saas_motor_settings WHERE id=1 AND ambiente=?",
    [scope()],
  );
  const [s] = await rows(
    "SELECT CAST(id AS CHAR) id,CAST(plan_id AS CHAR) plan_id,periodicidad,precio,moneda,plan_snapshot,CASE WHEN estado='CANCELADA' THEN estado WHEN vencimiento<=UTC_TIMESTAMP(6) THEN 'VENCIDA' ELSE estado END estado FROM saas_suscripciones WHERE empresa_id=?",
    [e],
  );
  const planes: Record<string, unknown>[] = await rows(
    "SELECT CAST(id AS CHAR) id,nombre,descripcion,precio_mensual,precio_anual,max_sucursales,max_usuarios,max_mesas,(SELECT GROUP_CONCAT(modulo ORDER BY modulo SEPARATOR ',') FROM saas_plan_modulos WHERE plan_id=saas_planes.id) modulos_csv FROM saas_planes WHERE activo=1 AND visible=1 AND moneda='USD' ORDER BY CASE codigo WHEN 'BASICO' THEN 1 WHEN 'PROFESIONAL' THEN 2 WHEN 'PREMIUM' THEN 3 ELSE 4 END,nombre",
  );
  const renovacion = s?.estado === "ACTIVA";
  const anualAnticipado = renovacion && s.periodicidad === "MENSUAL";
  // Preserve the contracted snapshot for ordinary renewals; annual conversion uses the published catalog.
  const ofertaAnual = anualAnticipado
    ? planes.find((p) => String(p.id) === String(s.plan_id))
    : undefined;
  const ofertaAnualCatalogo = ofertaAnual ? { ...ofertaAnual } : null;
  if (renovacion) {
    const snap =
      typeof s.plan_snapshot === "string"
        ? JSON.parse(s.plan_snapshot)
        : s.plan_snapshot;
    let actual = planes.find((p) => String(p.id) === String(s.plan_id));
    if (!actual) {
      actual = {
        id: String(s.plan_id),
        nombre: snap.nombre,
        descripcion: null,
        precio_mensual: null,
        precio_anual: null,
      };
      planes.push(actual);
    }
    // La renovación conserva las prestaciones del contrato, no las del catálogo actualizado.
    actual.max_sucursales = snap.max_sucursales;
    actual.max_usuarios = snap.max_usuarios;
    actual.max_mesas = snap.max_mesas;
    actual.modulos_csv = Array.isArray(snap.modulos)
      ? snap.modulos.join(",")
      : "";
    actual.descripcion = null;
    if (s.periodicidad === "MENSUAL") actual.precio_mensual = s.precio;
    if (s.periodicidad === "ANUAL") actual.precio_anual = s.precio;
  }
  const presentar = ({
    modulos_csv,
    ...p
  }: RowDataPacket | Record<string, unknown>) => ({
    ...p,
    modulos: String(modulos_csv ?? "")
      .split(",")
      .filter(Boolean)
      .map((codigo) => ({
        codigo,
        nombre: catalogo.find((m) => m.codigo === codigo)?.nombre ?? codigo,
      })),
  });
  res.json({
    ok: true,
    data: {
      activo: !!Number(cfg?.activo),
      planes: planes.map((p) => presentar(p)),
      renovacion,
      anual_anticipado: !!anualAnticipado,
      oferta_anual_actual: ofertaAnualCatalogo
        ? presentar(ofertaAnualCatalogo)
        : null,
      plan_actual: s?.plan_id ?? null,
      periodicidad_actual: s?.periodicidad ?? null,
    },
  });
});
saasPayphoneTenant.get("/pagos", async (req, res) => {
  res.json({
    ok: true,
    data: await rows(
      `SELECT ${safeFields},EXISTS(SELECT 1 FROM saas_motor_refs r WHERE r.tx=p.client_tx) AS pago_netcom FROM saas_payphone_pagos p WHERE empresa_id=? ORDER BY creado_en DESC LIMIT 30`,
      [req.ctx!.empresaId],
    ),
  });
});
// An authenticated tenant may recover only its own existing payment.
saasPayphoneTenant.post("/pagos/:tx/reanudar", async (req, res) => {
  const tx = txSchema.parse(req.params.tx),
    x = req.ctx!;
  const [p] = await rows(
    "SELECT p.estado,p.monto_centavos,r.app_id,r.ambiente,r.payment_id FROM saas_payphone_pagos p JOIN saas_motor_refs r ON r.tx=p.client_tx JOIN empresas e ON e.id=p.empresa_id WHERE p.client_tx=? AND p.empresa_id=? AND e.activo=1 AND e.es_demo=0",
    [tx, x.empresaId],
  );
  if (!p) return fail(404, "Pago no encontrado");
  if (p.estado !== "PENDIENTE") return fail(409, "El pago ya no está pendiente. Actualice el historial.");
  const m = await savedMotor();
  if (p.app_id !== m.appId || p.ambiente !== scope())
    return fail(409, "Revise la aplicación y el ambiente de origen");

  const found = p.payment_id ? null : await requestMotor(m, "/by-key/" + encodeURIComponent(tx));
  if (found && (found.reference !== tx || found.scope !== scope() || found.currency !== "USD" || found.amount !== Number(p.monto_centavos)))
    return fail(409, "Pago incompatible con la referencia Netcom");
  const pid = String(p.payment_id || found?.payment_id || "");
  if (!z.string().uuid().safeParse(pid).success)
    return fail(409, "Netcom todavía no registra este intento. Solicite la verificación del administrador.");

  // This route never uses the creation endpoint.
  const r = await requestMotor(m, "/" + pid + "/resume", {});
  if (r.rejected || r.payment_id !== pid || r.reference !== tx ||
      r.scope !== scope() || r.currency !== "USD" || r.amount !== Number(p.monto_centavos))
    return fail(409, "Pago incompatible o no disponible en Netcom");
  if (r.internal_status !== "CREATED") {
    await reconcile(m, tx, pid);
    return fail(409, r.internal_status === "EXPIRED"
      ? "La sesión venció. Actualice el historial y seleccione nuevamente el plan."
      : "La sesión ya fue utilizada o el pago cambió de estado. Consulte el historial antes de pagar.");
  }
  if (typeof r.checkout_url !== "string" ||
      !/^https:\/\/pay\.netcomprf\.com\/checkout#[a-f0-9]{64}$/.test(r.checkout_url))
    return fail(409, "URL de pago inválida");
  const current = await transaction(async (c) => {
    const [row] = await q(c,
      "SELECT p.estado,r.payment_id FROM saas_payphone_pagos p JOIN saas_motor_refs r ON r.tx=p.client_tx WHERE r.tx=? AND p.empresa_id=? FOR UPDATE",
      [tx, x.empresaId]);
    if (!row || row.estado !== "PENDIENTE" || (row.payment_id && row.payment_id !== pid)) return false;
    await c.execute("UPDATE saas_motor_refs SET payment_id=? WHERE tx=? AND payment_id IS NULL", [pid,tx]);
    return true;
  });
  if (!current) return fail(409, "El estado del pago cambió. Actualice el historial.");
  return res.json({ok:true,data:{checkout_url:r.checkout_url,scope:r.scope,payment_id:pid}});
});
saasPayphoneTenant.post("/iniciar", async (req, res) => {
  const b = z
      .object({
        plan_id: id,
        periodicidad: period,
        acepta: z.literal(true),
        total_centavos: z.number().int().positive().max(100000000),
      })
      .strict()
      .parse(req.body),
    x = req.ctx!;
  const motor = await savedMotor().catch(() => fail(409, "Configure Netcom"));
  const data = await transaction(async (c) => {
    const [e] = await q(
      c,
      "SELECT activo,es_demo FROM empresas WHERE id=? FOR UPDATE",
      [x.empresaId],
    );
    if (!Number(e?.activo)) fail(403, "Empresa no disponible");
    if (Number(e?.es_demo))
      fail(409, "Las empresas demo no requieren pago de suscripción.");

    const [cfg] = await q(
      c,
      "SELECT * FROM saas_motor_settings WHERE id=1 AND ambiente=? AND app_id=? FOR UPDATE",
      [scope(), motor.appId],
    );
    if (!Number(cfg?.activo)) return fail(409, "Cobros Netcom deshabilitados");
    const pending = await q(
      c,
      "SELECT client_tx FROM saas_payphone_pagos WHERE empresa_id=? AND ((estado='PENDIENTE' AND (client_tx IN (SELECT tx FROM saas_motor_refs) OR vence>UTC_TIMESTAMP(6) OR callback_id IS NOT NULL)) OR estado IN ('CONFIRMADO','REVISION')) LIMIT 1",
      [x.empresaId],
    );
    if (pending.length)
      fail(
        409,
        "Existe un pago pendiente o en revisión. Consulte su historial antes de pagar nuevamente.",
      );
    const [s] = await q(
      c,
      "SELECT *,CASE WHEN estado='CANCELADA' THEN estado WHEN vencimiento<=UTC_TIMESTAMP(6) THEN 'VENCIDA' ELSE estado END efectivo FROM saas_suscripciones WHERE empresa_id=? FOR UPDATE",
      [x.empresaId],
    );
    let precio: string, snapshot: string;
    const anualAnticipado =
      s?.efectivo === "ACTIVA" &&
      s.periodicidad === "MENSUAL" &&
      b.periodicidad === "ANUAL";
    if (s?.efectivo === "ACTIVA" && !anualAnticipado) {
      if (String(s.plan_id) !== b.plan_id || s.periodicidad !== b.periodicidad)
        fail(
          409,
          "El cambio de plan requiere terminar el período activo, salvo la contratación anual desde un plan mensual. No se realizan prorrateos.",
        );
      if (s.moneda !== "USD") fail(409, "Moneda no admitida");
      precio = String(s.precio);
      snapshot = json(s.plan_snapshot);
    } else {
      const [p] = await q(
        c,
        "SELECT * FROM saas_planes WHERE id=? AND activo=1 AND visible=1 FOR UPDATE",
        [b.plan_id],
      );
      if (!p || p.moneda !== "USD") return fail(409, "Plan no disponible");
      const v =
        b.periodicidad === "MENSUAL" ? p.precio_mensual : p.precio_anual;
      if (v === null) fail(409, "Periodicidad no disponible");
      precio = String(v);
      const m = await q(
        c,
        "SELECT modulo FROM saas_plan_modulos WHERE plan_id=? ORDER BY modulo",
        [b.plan_id],
      );
      snapshot = JSON.stringify({
        id: b.plan_id,
        nombre: p.nombre,
        codigo: p.codigo,
        revision: p.revision,
        max_sucursales: p.max_sucursales,
        max_usuarios: p.max_usuarios,
        max_mesas: p.max_mesas,
        modulos: m.map((v) => v.modulo),
      });
    }
    const amount = Math.round(Number(precio) * 100);
    if (
      !Number.isSafeInteger(amount) ||
      amount <= 0 ||
      amount > 100000000 ||
      amount !== b.total_centavos
    )
      fail(
        409,
        "El importe cambió o no admite pago en línea. Actualice los planes.",
      );
    const tax = amount - Math.round(amount / (1 + Number(cfg!.iva) / 100));
    const tx = "SAAS" + randomBytes(14).toString("hex");
    await c.execute(
      "INSERT INTO saas_payphone_pagos(client_tx,empresa_id,suscripcion_id,revision_esperada,usuario_id,plan_id,periodicidad,plan_snapshot,monto_centavos,iva_centavos,store_id,token_cifrado,vence) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP(6)+INTERVAL 15 MINUTE)",
      [
        tx,
        x.empresaId,
        s ? String(s.id) : null,
        s ? Number(s.revision) : null,
        x.usuarioId,
        b.plan_id,
        b.periodicidad,
        snapshot,
        amount,
        tax,
        "NETCOM",
        "-",
      ],
    );

    await c.execute(
      "INSERT INTO saas_motor_refs(tx,app_id,ambiente) VALUES(?,?,?)",
      [tx, motor.appId, scope()],
    );
    return { tx, amount, tax };
  });
  const { tx, amount, tax } = data;
  const result = await create(motor, tx, amount, tax);
  res.status(201).json({ ok: true, data: result });
});
export const saasPayphonePublic = Router();
saasPayphonePublic.use(
  noCache,
  rateLimit({
    windowMs: 60000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);
async function apply(tx: string) {
  return transaction(async (c) => {
    const [initial] = await q(
      c,
      "SELECT CAST(empresa_id AS CHAR) empresa_id FROM saas_payphone_pagos WHERE client_tx=?",
      [tx],
    );
    if (!initial) return fail(404, "Pago no encontrado");
    const [e] = await q(
      c,
      "SELECT activo,es_demo FROM empresas WHERE id=? FOR UPDATE",
      [initial.empresa_id],
    );
    const [p] = await q(
      c,
      "SELECT * FROM saas_payphone_pagos WHERE client_tx=? FOR UPDATE",
      [tx],
    );
    if (!p) return fail(404, "Pago no encontrado");
    if (p.estado !== "CONFIRMADO") return { estado: String(p.estado) };
    const [s] = await q(
      c,
      "SELECT *,CASE WHEN estado='CANCELADA' THEN estado WHEN vencimiento<=UTC_TIMESTAMP(6) THEN 'VENCIDA' ELSE estado END efectivo FROM saas_suscripciones WHERE empresa_id=? FOR UPDATE",
      [String(p.empresa_id)],
    );
    if (
      !Number(e?.activo) ||
      Number(e?.es_demo) ||
      (s ? String(s.id) : null) !==
        (p.suscripcion_id === null ? null : String(p.suscripcion_id)) ||
      (s ? Number(s.revision) : null) !==
        (p.revision_esperada === null ? null : Number(p.revision_esperada))
    ) {
      await c.execute(
        "UPDATE saas_payphone_pagos SET estado='REVISION',detalle='La empresa o suscripción cambió después de iniciar el pago' WHERE client_tx=?",
        [tx],
      );
      return { estado: "REVISION" };
    }
    const unit = p.periodicidad === "MENSUAL" ? "MONTH" : "YEAR",
      precio = (Number(p.monto_centavos) / 100).toFixed(2),
      snapshot = json(p.plan_snapshot);
    const extend = s?.efectivo === "ACTIVA";
    const base = extend
      ? "GREATEST(vencimiento,UTC_TIMESTAMP(6))"
      : "UTC_TIMESTAMP(6)";
    let sid: string;
    if (s) {
      sid = String(s.id);
      await c.execute(
        `UPDATE saas_suscripciones SET plan_id=?,periodicidad=?,estado='ACTIVA',vencimiento=DATE_ADD(${base},INTERVAL 1 ${unit}),inicio=${extend ? "inicio" : "UTC_TIMESTAMP(6)"},precio=?,moneda='USD',plan_snapshot=?,revision=revision+1 WHERE id=?`,
        [String(p.plan_id), p.periodicidad, precio, snapshot, sid],
      );
    } else
      sid = await insert(
        c,
        `INSERT INTO saas_suscripciones(empresa_id,plan_id,periodicidad,estado,inicio,vencimiento,precio,moneda,plan_snapshot,prueba_utilizada) VALUES(?,?,?,'ACTIVA',UTC_TIMESTAMP(6),DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 ${unit}),?,'USD',?,0)`,
        [
          String(p.empresa_id),
          String(p.plan_id),
          p.periodicidad,
          precio,
          snapshot,
        ],
      );
    const [next] = await q(c, "SELECT * FROM saas_suscripciones WHERE id=?", [
      sid,
    ]);
    await c.execute(
      "INSERT INTO saas_suscripcion_historial(suscripcion_id,administrador_id,accion,motivo,anterior,nuevo) VALUES(?,NULL,?,?,?,?)",
      [
        sid,
        "pago_payphone",
        "Pago SaaS " + tx,
        s ? JSON.stringify(s) : null,
        JSON.stringify(next),
      ],
    );
    await c.execute(
      "UPDATE saas_payphone_pagos SET estado='APLICADO',aplicado_en=UTC_TIMESTAMP(6),suscripcion_id=? WHERE client_tx=?",
      [sid, tx],
    );
    return { estado: "APLICADO" };
  });
}
const probeEnabled = () =>
  process.env.NETCOM_PROBE_ENABLED === "1" &&
  process.env.NODE_ENV !== "production";
async function savedMotor() {
  const [r] = await rows(
    "SELECT app_id,token_enc,webhook_enc FROM saas_netcom_config WHERE id=1",
  );
  if (!r) throw Error("missing");
  function read(value: string, kind: string) {
    const data = JSON.parse(open(value));
    if (
      data.motor !== "netcom" ||
      data.appId !== r!.app_id ||
      data.kind !== kind ||
      typeof data.value !== "string"
    )
      throw Error("invalid");
    return String(data.value);
  }
  return {
    appId: String(r.app_id),
    token: read(r.token_enc, "token"),
    secret: read(r.webhook_enc, "webhook"),
  };
}
saasPayphoneAdmin.post(
  "/motor/probar",
  rateLimit({ windowMs: 60000, limit: 6 }),
  async (_req, res) => {
    const report = (...checks: string[]) => {
      res.json({ ok: true, data: { checks } });
    };
    if (!probeEnabled())
      return report("Prueba deshabilitada en el backend NRF.");
    const cfg = await savedMotor().catch(() => null);
    if (!cfg)
      return report(
        "Revise las credenciales guardadas y la clave de cifrado de NRF.",
      );
    const base =
      process.env.NETCOM_API_ORIGIN || process.env.NETCOM_PROBE_ORIGIN || "";
    try {
      const u = new URL(base);
      if (
        u.origin !== base ||
        !(
          u.protocol === "https:" ||
          (u.protocol === "http:" &&
            ["localhost", "127.0.0.1"].includes(u.hostname))
        )
      )
        throw Error();
    } catch {
      return report("Configure NETCOM_PROBE_ORIGIN sin ruta ni barra final.");
    }
    try {
      const result = await fetch(base + "/api/v1/connection/test", {
        method: "POST",
        redirect: "error",
        headers: {
          "X-App-Id": cfg.appId,
          Authorization: "Bearer " + cfg.token,
        },
        signal: AbortSignal.timeout(17500),
      });
      if (!result.ok)
        return report(
          (
            {
              401: "ID o token inválido, vencido, revocado o aplicación inactiva.",
              403: "Acceso rechazado. Compruebe que la aplicación sea TEST.",
              404: "Verifique la ruta, la versión y NETCOM_PROBE_ENABLED del motor.",
              429: "Límite de pruebas alcanzado. Espere un minuto.",
            } as Record<number, string>
          )[result.status] || "Error del motor HTTP " + result.status,
        );
      const d = z
        .object({
          appId: z.literal(cfg.appId),
          scope: z.literal("TEST"),
          provider: z.boolean(),
          returns: z.boolean(),
          checkout: z.boolean(),
          webhook: z.boolean().nullable(),
        })
        .safeParse(await result.json());
      if (!d.success) return report("Respuesta inesperada del motor.");
      const { provider, returns, checkout, webhook } = d.data;
      report(
        "Netcom conectado. Aplicación TEST activa y token válido",
        provider
          ? "Proveedor TEST configurado"
          : "Revise configuración Proveedor TEST",
        returns ? "Retorno TEST configurado" : "Falta retorno exclusivo TEST",
        checkout
          ? "Checkout habilitado en el motor"
          : "Checkout deshabilitado o incompleto. No hace falta activarlo para probar",
        webhook === null
          ? "Revise URL y dominio del webhook TEST"
          : webhook
            ? "Webhook firmado confirmado"
            : "Webhook sin confirmar. Revise HTTPS, lista de hosts, reloj y secreto",
      );
    } catch {
      report(
        "No se pudo validar la respuesta de Netcom. Revise red, origen y tiempo de espera.",
      );
    }
  },
);
saasPayphonePublic.post("/motor/prueba", async (req, res) => {
  if (req.body?.type !== "connection.test") return receive(req, res, "TEST");
  if (!probeEnabled()) return res.sendStatus(404);
  const event = z
    .object({
      type: z.literal("connection.test"),
      scope: z.literal("TEST"),
      app_id: z.string().max(64),
      event_id: z.string().uuid(),
    })
    .strict()
    .safeParse(req.body);
  const ts = req.get("X-Netcom-Timestamp") || "";
  if (
    !event.success ||
    req.get("X-Netcom-Event-Id") !== event.data.event_id ||
    !/^\d{10}$/.test(ts) ||
    Math.abs(Date.now() / 1000 - Number(ts)) > 120
  )
    return res.sendStatus(400);
  const cfg = await savedMotor().catch(() => null);
  if (!cfg || event.data.app_id !== cfg.appId) return res.sendStatus(401);
  const sign = (prefix: string) =>
    createHmac("sha256", cfg.secret)
      .update(prefix + "." + JSON.stringify(event.data))
      .digest("hex");
  const actual = Buffer.from(req.get("X-Netcom-Signature") || ""),
    expected = Buffer.from("sha256=" + sign(ts));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return res.sendStatus(401);
  return res.set("X-Netcom-Ack", sign("ack")).status(204).end();
});
saasPayphoneAdmin.post("/pagos/:tx/aplicar", async (req, res) => {
  const tx = txSchema.parse(req.params.tx);
  res.json({ ok: true, data: await apply(tx) });
});

type Motor = Awaited<ReturnType<typeof savedMotor>>;
async function requestMotor(m: Motor, path: string, body?: object) {
  try {
    const response = await fetch(origin() + "/api/v1/payments" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        "X-App-Id": m.appId,
        Authorization: "Bearer " + m.token,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12000),
      redirect: "error",
      cache: "no-store",
    });
    if (body && [400, 401, 403, 404, 422].includes(response.status))
      return { rejected: true };
    if (!body && response.status === 404 && path.startsWith("/by-key/")) return null;
    if (!response.ok) {
      console.warn("Netcom HTTP", response.status, body ? "create" : "lookup");
      return fail(503, `Netcom respondió HTTP ${response.status}. Consulte el historial antes de reintentar.`);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.warn("Netcom: fallo de transporte o respuesta", error instanceof Error ? error.name : "unknown");
    return fail(
      503,
      "Sin confirmación de Netcom. Consulte el historial y verifique el pago antes de reintentar.",
    );
  }
}
async function create(
  m: Motor,
  tx: string,
  amount: number,
  tax: number,
  retry = false,
) {
  const r = await requestMotor(m, "", {
    reference: tx,
    idempotency_key: tx,
    amount,
    amount_with_tax: tax ? amount - tax : 0,
    amount_without_tax: tax ? 0 : amount,
    tax,
    currency: "USD",
  });
  if (r.rejected && !retry) {
    await transaction(async (c) => {
      await c.execute(
        "UPDATE saas_payphone_pagos p JOIN saas_motor_refs r ON r.tx=p.client_tx SET p.estado='CANCELADO',p.detalle='Solicitud rechazada por Netcom' WHERE r.tx=? AND r.payment_id IS NULL AND p.estado='PENDIENTE'",
        [tx],
      );
    });
    return fail(409, "Netcom rechazó la solicitud. Revise la configuración.");
  }
  if (
    !z.string().uuid().safeParse(r.payment_id).success ||
    r.reference !== tx ||
    r.scope !== scope() ||
    r.amount !== amount ||
    r.currency !== "USD" ||
    !/^https:\/\/pay\.netcomprf\.com\/checkout#[a-f0-9]{64}$/.test(
      r.checkout_url,
    )
  )
    return fail(409, "Verifique ambiente, importe y URL del checkout Netcom.");
  await transaction(async (c) => {
    await c.execute(
      "UPDATE saas_motor_refs SET payment_id=? WHERE tx=? AND payment_id IS NULL",
      [r.payment_id, tx],
    );
  });
  return {
    checkout_url: r.checkout_url,
    scope: r.scope,
    payment_id: r.payment_id,
  };
}
async function reconcile(m: Motor, tx: string, pid: string) {
  const r = await requestMotor(m, "/" + pid);
  const estado = await transaction(async (c) => {
    const [p] = await q(
      c,
      "SELECT p.estado,p.monto_centavos,r.* FROM saas_motor_refs r JOIN saas_payphone_pagos p ON p.client_tx=r.tx WHERE r.tx=? FOR UPDATE",
      [tx],
    );
    if (
      !p ||
      p.app_id !== m.appId ||
      p.ambiente !== scope() ||
      r.scope !== scope() ||
      r.reference !== tx ||
      pid !== r.payment_id ||
      (p.payment_id && p.payment_id !== pid) ||
      r.amount !== Number(p.monto_centavos) ||
      r.currency !== "USD"
    )
      return fail(409, "Pago incompatible con la referencia Netcom");
    if (p.estado !== "PENDIENTE") return String(p.estado);
    await c.execute("UPDATE saas_motor_refs SET payment_id=? WHERE tx=?", [
      pid,
      tx,
    ]);
    const state = String(r.internal_status);
    if (["CREATED", "PENDING", "CONFIRMING"].includes(state))
      return "PENDIENTE";
    if (
      state === "APPROVED" &&
      scope() === "PRODUCTION" &&
      r.provider_transaction_id
    ) {
      await c.execute(
        "UPDATE saas_payphone_pagos SET estado='CONFIRMADO',provider_id=?,autorizacion=?,confirmado_en=UTC_TIMESTAMP(6) WHERE client_tx=?",
        [
          String(r.provider_transaction_id),
          String(r.authorization_code || "").slice(0, 200),
          tx,
        ],
      );
      return "CONFIRMADO";
    }
    const next =
      ["CANCELLED", "DECLINED", "EXPIRED"].includes(state) ||
      (state === "APPROVED" && scope() === "TEST")
        ? "CANCELADO"
        : "REVISION";
    await c.execute(
      "UPDATE saas_payphone_pagos SET estado=?,detalle=? WHERE client_tx=?",
      [next, "Netcom " + scope() + " " + state, tx],
    );
    return next;
  });
  return estado === "CONFIRMADO" ? apply(tx) : { estado };
}
async function receive(
  req: import("express").Request,
  res: import("express").Response,
  env: string,
) {
  const ts = req.get("X-Netcom-Timestamp") || "",
    event = req.body;
  if (
    scope() !== env ||
    event?.scope !== env ||
    !/^\d{10}$/.test(ts) ||
    Math.abs(Date.now() / 1000 - Number(ts)) > 120 ||
    !z.string().uuid().safeParse(event.payment_id).success ||
    !txSchema.safeParse(event.reference).success ||
    !event.event_id ||
    req.get("X-Netcom-Event-Id") !== event.event_id
  )
    return res.sendStatus(400);
  const m = await savedMotor();
  const expected = Buffer.from(
    "sha256=" +
      createHmac("sha256", m.secret)
        .update(ts + "." + JSON.stringify(event))
        .digest("hex"),
  );
  const actual = Buffer.from(req.get("X-Netcom-Signature") || "");
  if (
    event.app_id !== m.appId ||
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual)
  )
    return res.sendStatus(401);
  await reconcile(m, event.reference, event.payment_id);
  return res.sendStatus(204);
}
saasPayphonePublic.post("/motor/webhook", (req, res) =>
  receive(req, res, "PRODUCTION"),
);

// Browser return is only a locator. The authoritative result is obtained from
// Netcom with the backend credentials, never from the browser's status field.
saasPayphonePublic.post("/motor/confirmar", async (req, res) => {
  const parsed = z.object({ payment_id: z.string().uuid() }).strict().safeParse(req.body);
  if (!parsed.success) return fail(400, "Referencia de pago Netcom inválida");
  if (scope() !== "PRODUCTION") return fail(409, "Confirmación fuera del ambiente de producción");
  const pid = parsed.data.payment_id;
  const m = await savedMotor();
  let [p] = await rows(
    "SELECT r.tx,r.payment_id,r.app_id,r.ambiente,p.estado FROM saas_motor_refs r JOIN saas_payphone_pagos p ON p.client_tx=r.tx WHERE r.payment_id=? AND r.app_id=? AND r.ambiente='PRODUCTION'",
    [pid, m.appId],
  );
  if (!p) {
    // Recover the association if the initial create response was lost.
    // GET only: this does not create a payment or submit another charge.
    const remote = await requestMotor(m, "/" + pid);
    if (remote.payment_id !== pid || remote.scope !== "PRODUCTION" ||
        !txSchema.safeParse(remote.reference).success)
      return fail(404, "Pago no encontrado");
    [p] = await rows(
      "SELECT r.tx,r.payment_id,r.app_id,r.ambiente,p.estado FROM saas_motor_refs r JOIN saas_payphone_pagos p ON p.client_tx=r.tx WHERE r.tx=? AND r.app_id=? AND r.ambiente='PRODUCTION'",
      [remote.reference, m.appId],
    );
    if (!p || (p.payment_id && p.payment_id !== pid))
      return fail(404, "Pago no encontrado");
  }
  // An applied payment is an idempotent success; no more license extension.
  const result = p.payment_id === pid && ["APLICADO", "CANCELADO", "REVISION"].includes(String(p.estado))
    ? { estado: String(p.estado) }
    : await reconcile(m, String(p.tx), pid);
  // Public response intentionally contains no customer data or receipt.
  return res.json({ ok: true, data: { estado: result.estado } });
});

saasPayphoneAdmin.post("/pagos/:tx/confirmar", async (req, res) => {
  const tx = txSchema.parse(req.params.tx),
    m = await savedMotor();
  const [r] = await rows(
    "SELECT r.*,p.estado,p.monto_centavos,p.iva_centavos FROM saas_motor_refs r JOIN saas_payphone_pagos p ON p.client_tx=r.tx WHERE tx=?",
    [tx],
  );
  if (!r || r.app_id !== m.appId || r.ambiente !== scope())
    return fail(409, "Revise la aplicación y el ambiente de origen");
  if (r.estado !== "PENDIENTE")
    return res.json({ ok: true, data: { estado: r.estado } });
  if (!r.payment_id) {
    const [active] = await rows(
      "SELECT activo FROM saas_motor_settings WHERE id=1 AND ambiente=? AND app_id=?",
      [scope(), m.appId],
    );
    if (!Number(active?.activo))
      return fail(
        409,
        "Verifique la referencia en Netcom. Cobros desactivados.",
      );
    r.payment_id = (
      await create(
        m,
        tx,
        Number(r.monto_centavos),
        Number(r.iva_centavos),
        true,
      )
    ).payment_id;
  }
  res.json({ ok: true, data: await reconcile(m, tx, r.payment_id) });
});

// Reconcile without creating new payments. The manual action remains available
// for attempts that never reached Netcom.
export function startSaasPaymentWorker() {
  let running = false, stopped = false, cursor = "";
  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      const m = await savedMotor();
      const pending = await rows(
        "SELECT r.tx,r.payment_id,p.estado FROM saas_motor_refs r JOIN saas_payphone_pagos p ON p.client_tx=r.tx WHERE r.app_id=? AND r.ambiente=? AND p.estado IN ('PENDIENTE','CONFIRMADO') AND r.tx>? ORDER BY r.tx LIMIT 20",
        [m.appId, scope(), cursor],
      );
      for (const p of pending) {
        if (stopped) break;
        cursor = String(p.tx);
        try {
          if (p.estado === "CONFIRMADO" && scope() === "PRODUCTION") { await apply(cursor); continue; }
          if (p.estado !== "PENDIENTE") continue;
          const found = p.payment_id ? null : await requestMotor(m, "/by-key/" + encodeURIComponent(cursor));
          const pid = p.payment_id || found?.payment_id;
          if (z.string().uuid().safeParse(pid).success) await reconcile(m, cursor, pid);
        } catch (error) {
          console.warn("Netcom reconciliation pending", error instanceof Error ? error.name : "unknown");
        }
      }
      if (pending.length < 20) cursor = "";
    } catch { /* Configuration may not yet exist. Retry on the next tick. */ }
    finally { running = false; }
  };
  const timer = setInterval(() => void tick(), 30000);
  timer.unref();
  void tick();
  return () => { stopped = true; clearInterval(timer); };
}
