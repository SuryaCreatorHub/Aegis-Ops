import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { dbCreateUser, dbFindUserByEmail } from "./supabase.js";

const router = express.Router();

function getJwtSecret() {
  return process.env.JWT_SECRET || "aegisops_dev_secret_change_me";
}

function signUserToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role || "operator",
    },
    getJwtSecret(),
    { expiresIn: "24h" }
  );
}

function sanitizeUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role || "operator",
  };
}

const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(6, "Password must be at least 6 characters").max(100),
});

const loginSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});

router.post("/register", async (req, res) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid registration data",
      });
    }

    const { name, email, password } = parsed.data;
    const existing = await dbFindUserByEmail(email);
    if (existing) {
      return res.status(409).json({ error: "An account with this email already exists." });
    }

    const password_hash = await bcrypt.hash(password, 10);
    const user = await dbCreateUser({ email, name, password_hash, role: "operator" });
    const token = signUserToken(user);

    return res.status(201).json({ token, user: sanitizeUser(user) });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Registration failed" });
  }
});

router.post("/login", async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid login credentials",
      });
    }

    const { email, password } = parsed.data;
    const user = await dbFindUserByEmail(email);
    if (!user) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    const token = signUserToken(user);
    return res.json({ token, user: sanitizeUser(user) });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Login failed" });
  }
});

router.post("/demo-login", async (_req, res) => {
  try {
    const demoEmail = "demo@aegisops.ai";
    let user = await dbFindUserByEmail(demoEmail);

    if (!user) {
      const password_hash = await bcrypt.hash("DemoOperator#2026", 10);
      user = await dbCreateUser({
        email: demoEmail,
        name: "Demo Security Operator",
        password_hash,
        role: "lead_operator",
      });
    }

    const token = signUserToken(user);
    return res.json({ token, user: sanitizeUser(user) });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Demo login failed" });
  }
});

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing or invalid Authorization header" });
  }

  const token = header.slice(7).trim();
  try {
    const payload = jwt.verify(token, getJwtSecret());
    req.user = payload;
    return next();
  } catch {
    return res.status(401).json({ error: "Session expired or invalid token" });
  }
}

export default router;
