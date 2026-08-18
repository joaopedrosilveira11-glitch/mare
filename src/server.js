const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const app = express();
const PORT = Number(process.env.PORT || 3001);
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
const WHATSAPP_PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
const WHATSAPP_ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN || '';
const WHATSAPP_API_BASE = process.env.WHATSAPP_API_BASE || 'https://graph.facebook.com/v18.0';

const memoryUsers = [];
const memoryOrders = [];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }
});

const supabase = process.env.SUPABASE_URL && (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY)
  ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY, {
      auth: { persistSession: false }
    })
  : null;

console.log('[DIAGNOSTICO] SUPABASE_URL definida:', Boolean(process.env.SUPABASE_URL));
console.log('[DIAGNOSTICO] SUPABASE_SERVICE_ROLE_KEY definida:', Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY));
console.log('[DIAGNOSTICO] SUPABASE_ANON_KEY definida:', Boolean(process.env.SUPABASE_ANON_KEY));
console.log('[DIAGNOSTICO] Cliente Supabase criado:', Boolean(supabase));

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

function createToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, name: user.name },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({ message: 'Token ausente.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (error) {
    return res.status(401).json({ message: 'Token inválido.' });
  }
}

function isAdminEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;
  if (ADMIN_EMAILS.length === 0) return true;
  return ADMIN_EMAILS.includes(normalized);
}

function requireAdmin(req, res, next) {
  if (!req.user || !isAdminEmail(req.user.email)) {
    return res.status(403).json({ message: 'Acesso administrativo negado.' });
  }
  next();
}

async function findUserByEmail(email) {
  const emailNorm = String(email || '').trim().toLowerCase();

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('email', emailNorm)
        .maybeSingle();

      if (!error && data) return data;
    } catch (error) {
      console.warn('Supabase users lookup failed:', error.message);
    }
  }

  return memoryUsers.find((user) => user.email === emailNorm) || null;
}

async function findUserById(id) {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (!error && data) return data;
    } catch (error) {
      console.warn('Supabase user by id lookup failed:', error.message);
    }
  }

  return memoryUsers.find((user) => user.id === id) || null;
}

function serializeUser(user = {}) {
  return {
    id: user.id,
    name: String(user.name || '').trim(),
    email: String(user.email || '').trim().toLowerCase(),
    telefone: user.telefone || '',
    endereco: user.endereco || '',
    cidade: user.cidade || '',
    bio: user.bio || '',
    foto: user.foto || '',
    isAdmin: isAdminEmail(String(user.email || '').trim().toLowerCase())
  };
}

const CONFIG_KEYS = ['storeName', 'storePhone', 'metaPhoneNumberId', 'metaAccessToken', 'metaApiUrl'];
const memoryConfig = {};

async function readUserConfig(userId) {
  const fallback = memoryConfig[userId] || {};

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('app_config')
        .select('*')
        .eq('user_id', userId);

      if (!error && Array.isArray(data)) {
        const merged = { ...fallback };
        data.forEach((entry) => {
          if (entry && entry.key && Object.prototype.hasOwnProperty.call(entry, 'value')) {
            merged[entry.key] = entry.value;
          }
        });
        memoryConfig[userId] = merged;
        return merged;
      }
    } catch (error) {
      console.warn('Supabase config read failed:', error.message);
    }
  }

  return fallback;
}

async function writeUserConfig(userId, config = {}) {
  const next = {};
  CONFIG_KEYS.forEach((key) => {
    const value = config[key];
    next[key] = typeof value === 'string' ? value.trim() : (value == null ? '' : String(value));
  });

  if (supabase) {
    try {
      const rows = CONFIG_KEYS.map((key) => ({
        user_id: userId,
        key,
        value: next[key]
      }));

      const { data, error } = await supabase
        .from('app_config')
        .upsert(rows, { onConflict: 'user_id,key' })
        .select('*');

      if (!error && Array.isArray(data)) {
        const configMap = {};
        data.forEach((entry) => {
          if (entry && entry.key) configMap[entry.key] = entry.value;
        });
        memoryConfig[userId] = configMap;
        return configMap;
      }
    } catch (error) {
      console.warn('Supabase config write failed:', error.message);
    }
  }

  memoryConfig[userId] = next;
  return next;
}

async function createUser(userData) {
  const user = {
    id: userData.id || uuidv4(),
    name: String(userData.name || '').trim(),
    email: String(userData.email || '').trim().toLowerCase(),
    password_hash: userData.password_hash,
    telefone: userData.telefone || '',
    endereco: userData.endereco || '',
    cidade: userData.cidade || '',
    bio: userData.bio || '',
    foto: userData.foto || ''
  };

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('users')
        .insert([user])
        .select('*')
        .single();

      if (!error && data) return data;
    } catch (error) {
      console.warn('Supabase user insert failed:', error.message);
    }
  }

  memoryUsers.push(user);
  return user;
}

function normalizeOrderPayload(payload = {}, userId) {
  return {
    id: payload.id || uuidv4(),
    user_id: userId,
    cliente: String(payload.cliente || '').trim(),
    telefone: String(payload.telefone || '').trim(),
    pagamento: payload.pagamento || 'Pix',
    entrega: payload.entrega || null,
    obs: String(payload.obs || '').trim(),
    itens: Array.isArray(payload.itens) ? payload.itens : [],
    status: payload.status || 'novo',
    foto: payload.foto || null,
    criadoEm: Number(payload.criadoEm || Date.now())
  };
}

async function listOrdersByUser(userId) {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('user_id', userId)
        .order('criadoEm', { ascending: false });

      if (!error && Array.isArray(data)) {
        return data;
      }
    } catch (error) {
      console.warn('Supabase orders lookup failed:', error.message);
    }
  }

  return memoryOrders.filter((order) => order.user_id === userId);
}

async function upsertOrder(order) {
  const normalized = normalizeOrderPayload(order, order.user_id || order.userId);

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('orders')
        .upsert({ ...normalized, user_id: normalized.user_id }, { onConflict: 'id' })
        .select('*')
        .single();

      if (!error && data) return data;
      if (error) console.error('[DIAGNOSTICO] Supabase order upsert retornou erro:', JSON.stringify(error));
    } catch (error) {
      console.warn('Supabase order upsert failed:', error.message);
    }
  }

  const index = memoryOrders.findIndex((item) => item.id === normalized.id);
  if (index >= 0) {
    memoryOrders[index] = normalized;
  } else {
    memoryOrders.push(normalized);
  }

  return normalized;
}

async function deleteOrderById(orderId, userId) {
  if (supabase) {
    try {
      const { error } = await supabase
        .from('orders')
        .delete()
        .eq('id', orderId)
        .eq('user_id', userId);

      if (!error) return true;
    } catch (error) {
      console.warn('Supabase order delete failed:', error.message);
    }
  }

  const initialLength = memoryOrders.length;
  for (let i = memoryOrders.length - 1; i >= 0; i -= 1) {
    if (memoryOrders[i].id === orderId && memoryOrders[i].user_id === userId) {
      memoryOrders.splice(i, 1);
    }
  }

  return memoryOrders.length < initialLength;
}

app.post('/api/auth/register', async (req, res) => {
  const { name, email, password } = req.body || {};

  if (!name || !email || !password) {
    return res.status(400).json({ message: 'Nome, e-mail e senha são obrigatórios.' });
  }

  const existingUser = await findUserByEmail(email);
  if (existingUser) {
    return res.status(409).json({ message: 'Usuário já existe.' });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await createUser({
    name,
    email,
    password_hash: passwordHash
  });

  const token = createToken(user);

  return res.status(201).json({
    token,
    user: serializeUser(user)
  });
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({ message: 'E-mail e senha são obrigatórios.' });
  }

  const user = await findUserByEmail(email);
  if (!user) {
    return res.status(401).json({ message: 'Credenciais inválidas.' });
  }

  const validPassword = await bcrypt.compare(password, user.password_hash || '');
  if (!validPassword) {
    return res.status(401).json({ message: 'Credenciais inválidas.' });
  }

  const token = createToken(user);

  return res.json({
    token,
    user: serializeUser(user)
  });
});

app.get('/api/me', requireAuth, async (req, res) => {
  const user = await findUserById(req.user.id);
  if (!user) {
    return res.status(404).json({ message: 'Usuário não encontrado.' });
  }

  return res.json({ user: serializeUser(user) });
});

app.get('/api/profile', requireAuth, async (req, res) => {
  const user = await findUserById(req.user.id);
  if (!user) {
    return res.status(404).json({ message: 'Usuário não encontrado.' });
  }

  return res.json({ profile: serializeUser(user) });
});

app.put('/api/profile', requireAuth, async (req, res) => {
  const user = await findUserById(req.user.id);
  if (!user) {
    return res.status(404).json({ message: 'Usuário não encontrado.' });
  }

  const profile = {
    name: String(req.body?.nome || user.name || '').trim() || user.name,
    email: String(req.body?.email || user.email || '').trim().toLowerCase() || user.email,
    telefone: String(req.body?.telefone || user.telefone || '').trim(),
    endereco: String(req.body?.endereco || user.endereco || '').trim(),
    cidade: String(req.body?.cidade || user.cidade || '').trim(),
    bio: String(req.body?.bio || user.bio || '').trim(),
    foto: String(req.body?.foto || user.foto || '').trim()
  };

  const updated = { ...user, ...profile };

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('users')
        .update({
          name: updated.name,
          email: updated.email,
          telefone: updated.telefone,
          endereco: updated.endereco,
          cidade: updated.cidade,
          bio: updated.bio,
          foto: updated.foto
        })
        .eq('id', req.user.id)
        .select('*')
        .single();

      if (!error && data) {
        return res.json({ profile: serializeUser(data) });
      }
    } catch (error) {
      console.warn('Supabase profile update failed:', error.message);
    }
  }

  const idx = memoryUsers.findIndex((entry) => entry.id === req.user.id);
  if (idx >= 0) {
    memoryUsers[idx] = { ...memoryUsers[idx], ...updated };
  } else {
    memoryUsers.push({ ...updated, password_hash: user.password_hash || '' });
  }

  return res.json({ profile: serializeUser(updated) });
});

app.get('/api/config', requireAuth, async (req, res) => {
  const config = await readUserConfig(req.user.id);
  return res.json({ config });
});

app.put('/api/config', requireAuth, async (req, res) => {
  const payload = req.body || {};
  const config = {};

  CONFIG_KEYS.forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(payload, key)) {
      config[key] = typeof payload[key] === 'string' ? payload[key].trim() : String(payload[key] || '');
    }
  });

  const saved = await writeUserConfig(req.user.id, config);
  return res.json({ config: saved });
});

app.get('/api/admin/stats', requireAuth, requireAdmin, async (req, res) => {
  const allOrders = []; 
  if (supabase) {
    try {
      const { data, error } = await supabase.from('orders').select('*');
      if (!error && Array.isArray(data)) {
        allOrders.push(...data);
      }
    } catch (error) {
      console.warn('Supabase admin stats failed:', error.message);
    }
  }

  if (allOrders.length === 0) {
    allOrders.push(...memoryOrders);
  }

  const total = allOrders.length;
  const pendentes = allOrders.filter((order) => ['novo', 'preparo', 'pronto'].includes(order.status)).length;
  const faturamento = allOrders.reduce((sum, order) => {
    const itens = Array.isArray(order.itens) ? order.itens : [];
    return sum + itens.reduce((subtotal, item) => subtotal + (Number(item.qtd || 0) * Number(item.preco || 0)), 0);
  }, 0);

  return res.json({ total, pendentes, faturamento });
});

app.get('/api/admin/orders', requireAuth, requireAdmin, async (req, res) => {
  if (supabase) {
    try {
      const { data, error } = await supabase.from('orders').select('*').order('criadoEm', { ascending: false });
      if (!error && Array.isArray(data)) {
        return res.json(data);
      }
    } catch (error) {
      console.warn('Supabase admin orders failed:', error.message);
    }
  }

  return res.json(memoryOrders.slice().sort((a, b) => Number(b.criadoEm || 0) - Number(a.criadoEm || 0)));
});

app.get('/api/orders', requireAuth, async (req, res) => {
  const orders = await listOrdersByUser(req.user.id);
  return res.json(orders);
});

app.post('/api/orders', requireAuth, async (req, res) => {
  const payload = normalizeOrderPayload(req.body || {}, req.user.id);

  if (!payload.cliente || !payload.itens || payload.itens.length === 0) {
    return res.status(400).json({ message: 'Cliente e itens são obrigatórios.' });
  }

  const saved = await upsertOrder(payload);
  return res.status(201).json(saved);
});

app.put('/api/orders/:id', requireAuth, async (req, res) => {
  const existing = await listOrdersByUser(req.user.id);
  const current = existing.find((item) => item.id === req.params.id);

  if (!current) {
    return res.status(404).json({ message: 'Pedido não encontrado.' });
  }

  const payload = normalizeOrderPayload({ ...current, ...req.body, id: req.params.id }, req.user.id);
  const saved = await upsertOrder(payload);
  return res.json(saved);
});

app.delete('/api/orders/:id', requireAuth, async (req, res) => {
  const removed = await deleteOrderById(req.params.id, req.user.id);
  if (!removed) {
    return res.status(404).json({ message: 'Pedido não encontrado.' });
  }

  return res.json({ success: true, id: req.params.id });
});

async function uploadToStorage({ userId, file, folderName }) {
  const storageBucket = process.env.SUPABASE_STORAGE_BUCKET || 'order-images';
  const extension = path.extname(file.originalname || 'image.jpg') || '.jpg';
  const fileName = `${folderName}/${userId}/${Date.now()}-${uuidv4()}${extension}`;

  const { data, error } = await supabase.storage
    .from(storageBucket)
    .upload(fileName, file.buffer, {
      contentType: file.mimetype || 'image/jpeg',
      upsert: true
    });

  if (error) {
    const errorMessage = error.message || 'Erro desconhecido do Supabase Storage.';
    const isPolicyError = /row-level security|AccessDenied|policy/i.test(errorMessage);
    return {
      error: {
        status: 500,
        message: isPolicyError
          ? `Upload bloqueado pelo Storage: verifique o bucket "${storageBucket}" e as políticas RLS.`
          : 'Não foi possível enviar a imagem para o Supabase Storage.',
        details: errorMessage,
        bucket: storageBucket
      }
    };
  }

  const { data: publicUrlData } = supabase.storage.from(storageBucket).getPublicUrl(data.path);
  return { data: { url: publicUrlData.publicUrl, path: data.path } };
}

app.post('/api/upload', requireAuth, upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: 'Arquivo obrigatório.' });
  }

  if (!supabase) {
    return res.status(500).json({ message: 'Supabase não configurado. Configure as variáveis de ambiente.' });
  }

  try {
    const result = await uploadToStorage({ userId: req.user.id, file: req.file, folderName: 'orders' });
    if (result.error) {
      return res.status(result.error.status).json(result.error);
    }

    return res.json(result.data);
  } catch (error) {
    return res.status(500).json({
      message: 'Não foi possível enviar a imagem para o Supabase Storage.',
      details: error.message,
      bucket: process.env.SUPABASE_STORAGE_BUCKET || 'order-images'
    });
  }
});

app.post('/api/upload-profile', requireAuth, upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: 'Arquivo obrigatório.' });
  }

  if (!supabase) {
    return res.status(500).json({ message: 'Supabase não configurado. Configure as variáveis de ambiente.' });
  }

  try {
    const result = await uploadToStorage({ userId: req.user.id, file: req.file, folderName: 'profiles' });
    if (result.error) {
      return res.status(result.error.status).json(result.error);
    }

    return res.json(result.data);
  } catch (error) {
    return res.status(500).json({
      message: 'Não foi possível enviar a foto de perfil para o Supabase Storage.',
      details: error.message,
      bucket: process.env.SUPABASE_STORAGE_BUCKET || 'order-images'
    });
  }
});

app.post('/api/whatsapp/send', requireAuth, async (req, res) => {
  const { to, message } = req.body || {};

  if (!to || !message) {
    return res.status(400).json({ message: 'Telefone e mensagem são obrigatórios.' });
  }

  if (!WHATSAPP_ACCESS_TOKEN || !WHATSAPP_PHONE_NUMBER_ID) {
    return res.status(500).json({ message: 'Credenciais do WhatsApp Business não configuradas.' });
  }

  try {
        const response = await fetch(`${WHATSAPP_API_BASE}/${WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}`
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: message }
      })
    });

const data = await response.text();
    if (!response.ok) {
      throw new Error(data || 'Erro ao enviar mensagem.');
    }

    return res.json({ ok: true, response: data });
  } catch (error) {
    return res.status(500).json({ message: 'Erro ao enviar pela API do Meta.', error: error.message });
  }
});

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ message: 'Erro interno do servidor.' });
});

app.listen(PORT, () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
});