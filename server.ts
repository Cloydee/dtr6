import express from "express";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import path from "path";

const dbPath = process.env.NODE_ENV === 'production' ? ':memory:' : 'dtr.db';
let db: any;

try {
  db = new Database(dbPath);
  console.log(`Database initialized using: ${dbPath}`);
} catch (err) {
  console.warn("Failed to initialize file-based database, falling back to in-memory.");
  db = new Database(":memory:");
}

// Initialize database
db.exec(`
  CREATE TABLE IF NOT EXISTS employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'employee',
    category TEXT
  );

  CREATE TABLE IF NOT EXISTS dtr_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    morning_in TEXT,
    morning_out TEXT,
    afternoon_in TEXT,
    afternoon_out TEXT,
    remarks TEXT,
    UNIQUE(employee_id, date),
    FOREIGN KEY (employee_id) REFERENCES employees(id)
  );
`);

// Migration: Ensure category column exists in employees
try {
  const tableInfo = db.prepare("PRAGMA table_info(employees)").all() as any[];
  const hasCategory = tableInfo.some(col => col.name === 'category');
  if (!hasCategory) {
    db.exec("ALTER TABLE employees ADD COLUMN category TEXT");
    console.log("Migration: Added category column to employees");
  }
} catch (err) {
  console.error("Migration failed", err);
}

// Migration: Ensure remarks column exists in dtr_records
try {
  const tableInfo = db.prepare("PRAGMA table_info(dtr_records)").all() as any[];
  const hasRemarks = tableInfo.some(col => col.name === 'remarks');
  if (!hasRemarks) {
    db.exec("ALTER TABLE dtr_records ADD COLUMN remarks TEXT");
    console.log("Migration: Added remarks column to dtr_records");
  }
} catch (err) {
  console.error("Migration failed", err);
}

const jhsPersonnel = [
  "ABECIA, ANNABELLE M.",
  "BABAISON ADELINA H.",
  "BONACHITA, KAREN ROSE S.",
  "CABUSOG, CLOYD MARK M.",
  "NAMATA, MARIBETH O.",
  "TABALBA, IRFIL B.",
  "ROXAS, MARJON A.",
  "ROXAS, LUCIA A.",
  "MABILANGA, QUEENIE B.",
  "CHAVES, MINERVA MARDY R.",
  "TUDIO, MARIBEL S.",
  "ALON, JOANNIE S.",
  "LANO, GLAISA D.",
  "TROPEL, RACHEL ANN S.",
  "RABANES, APRIL ROSE C."
];

const shsPersonnel = [
  "WAMINAL DIVINA L.",
  "SARIGUMBA, SHERILL A.",
  "BACARRISAS, ELREGINE N.",
  "BADILLA, RAMIE A.",
  "PACUDAN, KEN ROJO A.",
  "ROXAS, JOANNA",
  "PACTURAN, DREXILE B."
];

const nonTeachingPersonnel = [
  "ALEGADO, CESARIO E.",
  "OWAB, PALMA ANA S.",
  "QUIPQUIPAN, ALEEN B.",
  "CAGAMPANG, CARYL L."
];

const employeeData = [
  ...jhsPersonnel.map(name => ({ name, category: 'JHS' })),
  ...shsPersonnel.map(name => ({ name, category: 'SHS' })),
  ...nonTeachingPersonnel.map(name => ({ name, category: 'NON_TEACHING' }))
];

const employeeNames = employeeData.map(e => e.name);

// Ensure Admin exists with correct credentials (always reset on startup)
db.prepare("INSERT OR REPLACE INTO employees (name, username, password, role, category) VALUES (?, ?, ?, ?, ?)")
  .run("Administrative Officer", "admin", "303991", "admin", "ADMIN");

// Ensure Developer exists with correct credentials (always reset on startup)
db.prepare("INSERT OR REPLACE INTO employees (name, username, password, role, category) VALUES (?, ?, ?, ?, ?)")
  .run("System Developer", "cmmc", "2662", "developer", "ADMIN");

// Seed employees if needed
const currentEmployees = db.prepare("SELECT name, category FROM employees WHERE role = 'employee'").all() as { name: string, category: string }[];
const currentNames = currentEmployees.map(e => e.name);

const needsReseed = employeeData.some(data => {
  const existing = currentEmployees.find(e => e.name === data.name);
  return !existing || existing.category !== data.category;
}) || currentNames.length !== employeeNames.length;

if (needsReseed) {
  console.log("Syncing employee list and categories...");
  
  // Add/Sync Employees
  employeeData.forEach(data => {
    let firstName = '';
    if (data.name.includes(',')) {
      const parts = data.name.split(',');
      firstName = parts[1].trim().split(' ')[0];
    } else {
      const parts = data.name.trim().split(/\s+/);
      firstName = parts.length > 1 ? parts[1] : parts[0];
    }
    const username = firstName.toLowerCase();
    db.prepare("INSERT OR IGNORE INTO employees (name, username, password, role, category) VALUES (?, ?, ?, ?, ?)")
      .run(data.name, username, "303991", "employee", data.category);
  });
}

// Migration to update all existing usernames and reset passwords to defaults on every startup
const allUsers = db.prepare("SELECT id, name, role FROM employees").all() as { id: number, name: string, role: string }[];
const updateAllCredentials = db.prepare("UPDATE employees SET username = ?, password = ? WHERE id = ?");
allUsers.forEach(emp => {
  try {
    let newUsername = '';
    let newPassword = '303991';
    
    if (emp.role === 'admin') {
      newUsername = 'admin';
      newPassword = '303991';
    } else if (emp.role === 'developer') {
      newUsername = 'cmmc';
      newPassword = '2662';
    } else {
      let firstName = '';
      if (emp.name.includes(',')) {
        const parts = emp.name.split(',');
        firstName = parts[1].trim().split(' ')[0];
      } else {
        const parts = emp.name.trim().split(/\s+/);
        firstName = parts.length > 1 ? parts[1] : parts[0];
      }
      newUsername = firstName.toLowerCase();
      newPassword = '303991';
    }
    updateAllCredentials.run(newUsername, newPassword, emp.id);
  } catch (err) {
    // Ignore unique constraint errors if they happen, but log them
    if (!(err as any).message.includes('UNIQUE constraint failed')) {
      console.error(`Failed to update credentials for ${emp.name}:`, err);
    }
  }
});

async function createApp() {
  const app = express();
  app.use(express.json());

  // Auth Middleware (Simple for demo)
  const auth = (req: any, res: any, next: any) => {
    const userId = req.headers['x-user-id'];
    if (!userId) return res.status(401).json({ error: "Unauthorized" });
    const user = db.prepare("SELECT * FROM employees WHERE id = ?").get(userId) as any;
    if (!user) return res.status(401).json({ error: "Unauthorized" });
    req.user = user;
    next();
  };

  // API Routes
  app.post("/api/login", (req, res) => {
    const { username, password } = req.body;
    // Use LOWER() for case-insensitive username matching
    const user = db.prepare("SELECT * FROM employees WHERE LOWER(username) = LOWER(?) AND password = ?").get(username, password) as any;
    if (user) {
      const { password, ...userWithoutPassword } = user;
      res.json(userWithoutPassword);
    } else {
      console.log(`Failed login attempt for username: "${username}" with password: "${password}"`);
      res.status(401).json({ error: "Invalid credentials" });
    }
  });

  app.get("/api/employees", auth, (req: any, res) => {
    const rows = db.prepare("SELECT id, name, role, category, username FROM employees ORDER BY name ASC").all();
    res.json(rows);
  });

  app.post("/api/employees/update-credentials", auth, (req: any, res) => {
    if (req.user.role !== 'developer') {
      return res.status(403).json({ error: "Forbidden: Developer access only" });
    }
    const { employeeId, newUsername, newPassword } = req.body;
    if (!employeeId || !newUsername || !newPassword) {
      return res.status(400).json({ error: "Missing required fields" });
    }
    try {
      db.prepare("UPDATE employees SET username = ?, password = ? WHERE id = ?").run(newUsername, newPassword, employeeId);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/employees/add", auth, (req: any, res) => {
    if (req.user.role !== 'admin' && req.user.role !== 'developer') {
      return res.status(403).json({ error: "Forbidden: Admin or Developer access only" });
    }
    const { name, category } = req.body;
    if (!name || !category) {
      return res.status(400).json({ error: "Missing required fields" });
    }
    try {
      let firstName = '';
      if (name.includes(',')) {
        const parts = name.split(',');
        firstName = parts[1].trim().split(' ')[0];
      } else {
        const parts = name.trim().split(/\s+/);
        firstName = parts.length > 1 ? parts[1] : parts[0];
      }
      const username = firstName.toLowerCase();
      const password = "303991"; // Default password
      const result = db.prepare("INSERT INTO employees (name, username, password, role, category) VALUES (?, ?, ?, ?, ?)")
        .run(name, username, password, "employee", category);
      res.json({ success: true, id: result.lastInsertRowid });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/records/month/:year/:month", auth, (req: any, res) => {
    const { year, month } = req.params;
    const datePrefix = `${year}-${month.padStart(2, '0')}%`;
    let rows;
    if (req.user.role === 'admin') {
      rows = db.prepare(`
        SELECT r.*, e.name as employee_name 
        FROM dtr_records r 
        JOIN employees e ON r.employee_id = e.id 
        WHERE r.date LIKE ?
      `).all(datePrefix);
    } else {
      rows = db.prepare(`
        SELECT r.*, e.name as employee_name 
        FROM dtr_records r 
        JOIN employees e ON r.employee_id = e.id 
        WHERE r.date LIKE ? AND r.employee_id = ?
      `).all(datePrefix, req.user.id);
    }
    res.json(rows);
  });

  app.get("/api/records/all/:year/:month", auth, (req: any, res) => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: "Forbidden" });
    }
    const { year, month } = req.params;
    const datePrefix = `${year}-${month.padStart(2, '0')}%`;
    const rows = db.prepare(`
      SELECT r.*, e.name as employee_name, e.category 
      FROM dtr_records r 
      JOIN employees e ON r.employee_id = e.id 
      WHERE r.date LIKE ?
    `).all(datePrefix);
    res.json(rows);
  });

  app.get("/api/records/employee/:employeeId/:year/:month", auth, (req: any, res) => {
    const { employeeId, year, month } = req.params;
    const datePrefix = `${year}-${month.padStart(2, '0')}%`;
    
    // Admin can see anyone, employees only themselves
    if (req.user.role !== 'admin' && req.user.id !== Number(employeeId)) {
      return res.status(403).json({ error: "Forbidden" });
    }

    const rows = db.prepare(`
      SELECT r.*, e.name as employee_name 
      FROM dtr_records r 
      JOIN employees e ON r.employee_id = e.id 
      WHERE r.date LIKE ? AND r.employee_id = ?
    `).all(datePrefix, employeeId);
    res.json(rows);
  });

  app.post("/api/records", auth, (req: any, res) => {
    const { employee_id, date, morning_in, morning_out, afternoon_in, afternoon_out, remarks } = req.body;
    
    // Security check: employees can only save their own records
    if (req.user.role !== 'admin' && req.user.id !== Number(employee_id)) {
      return res.status(403).json({ error: "Forbidden" });
    }

    try {
      const stmt = db.prepare(`
        INSERT INTO dtr_records (employee_id, date, morning_in, morning_out, afternoon_in, afternoon_out, remarks)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(employee_id, date) DO UPDATE SET
          morning_in = excluded.morning_in,
          morning_out = excluded.morning_out,
          afternoon_in = excluded.afternoon_in,
          afternoon_out = excluded.afternoon_out,
          remarks = excluded.remarks
      `);
      stmt.run(employee_id, date, morning_in, morning_out, afternoon_in, afternoon_out, remarks);
      res.json({ success: true });
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: "Failed to save record" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  return app;
}

const PORT = 3000;
const app = await createApp();

if (process.env.NODE_ENV !== 'production' || !process.env.VERCEL) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Environment: ${process.env.NODE_ENV}`);
    console.log(`Database Mode: ${dbPath === ':memory:' ? 'In-Memory (Ephemeral)' : 'File-based (Persistent)'}`);
    const count = db.prepare("SELECT count(*) as count FROM employees").get() as { count: number };
    const admin = db.prepare("SELECT username, password FROM employees WHERE role = 'admin'").get() as any;
    console.log(`Database initialized with ${count.count} users.`);
    console.log(`Admin user: ${admin?.username} / ${admin?.password}`);
    console.log("Default Credentials:");
    console.log("- Admin: admin / 303991");
    console.log("- Developer: cmmc / 2662");
    console.log("- Employees: [first name] / 303991");
  });
}

export default app;
