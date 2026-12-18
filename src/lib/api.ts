// src/lib/api.ts
// Central API Client for Sunbloom Adorn Customer Web

import type {
  Product,
  Category,
  Order,
  DeliverySettingsData,
  SiteSettings,
  CustomerQuery,
  CustomerQueryMessage,
} from '../types';

const RENDER_BACKEND_URL = 'https://backend-api-bonr.onrender.com';
const RAW_ENV_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  import.meta.env.PUBLIC_API_URL ||
  ''
).trim();
const isBrowser = typeof window !== 'undefined';
const isProductionHost =
  isBrowser && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1';
const pointsToLocalhost = /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(RAW_ENV_URL);

export const API_BASE_URL = RAW_ENV_URL
  ? (isProductionHost && pointsToLocalhost ? RENDER_BACKEND_URL : RAW_ENV_URL)
  : (import.meta.env.DEV ? '' : RENDER_BACKEND_URL);

// Generic Fetcher with Cold-Start Retry, Timeout, and Error Handling
export async function apiFetch<T>(
  endpoint: string,
  options: RequestInit & { token?: string | null; timeoutMs?: number; retries?: number } = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isGet = method === 'GET';
  const {
    token,
    timeoutMs = isGet ? 35000 : 15000,
    retries = isGet ? 2 : 0,
    headers: customHeaders,
    ...fetchOptions
  } = options;

  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE_URL}${endpoint}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(customHeaders as Record<string, string>),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const maxAttempts = isGet ? 1 + retries : 1;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...fetchOptions,
        method,
        headers,
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (isGet && [502, 503, 504].includes(response.status) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1200 * attempt));
        continue;
      }

      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        const error: any = new Error(errBody.message || errBody.error || `HTTP ${response.status}`);
        error.status = response.status;
        error.body = errBody;
        throw error;
      }

      return await response.json();
    } catch (err: any) {
      clearTimeout(timer);
      // Never retry 4xx client errors
      if (err?.status && err.status >= 400 && err.status < 500) {
        throw err;
      }
      lastError =
        err.name === 'AbortError'
          ? new Error('Request timed out. Please check your network connection.')
          : err;

      if (isGet && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1200 * attempt));
        continue;
      }
      throw lastError;
    }
  }

  throw lastError || new Error('Request failed');
}

// ── Auth & Customer Sync ──────────────────────────────────────────────────
export async function syncCustomerApi(token: string) {
  return apiFetch<{ success: boolean; customer: any }>('/api/auth/sync-customer', {
    method: 'POST',
    token,
  });
}

export async function getCustomerProfileApi(token: string) {
  return apiFetch<{ customer: any }>('/api/auth/customer/me', {
    method: 'GET',
    token,
  });
}

export async function updateCustomerProfileApi(token: string, data: any) {
  return apiFetch<{ success: boolean; customer: any }>('/api/auth/customer/me', {
    method: 'PUT',
    token,
    body: JSON.stringify(data),
  });
}


// ── Hero Banners ─────────────────────────────────────────────────────────
export interface HeroBanner {
  id: string;
  imageUrl: string;
  altText: string | null;
  linkUrl: string | null;
  sortOrder: number;
  createdAt: string;
}

export async function getBannersApi(): Promise<{ banners: HeroBanner[] }> {
  return apiFetch<{ banners: HeroBanner[] }>('/api/banners', {
    cache: 'no-store',
  });
}

// ── Products & Categories ────────────────────────────────────────────────
export async function getProductsApi(): Promise<{ products: Product[] }> {
  return apiFetch<{ products: Product[] }>('/api/products', { cache: 'no-store' });
}

export async function getProductBySlugApi(slug: string): Promise<Product> {
  try {
    return await apiFetch<Product>(`/api/products/slug/${encodeURIComponent(slug)}`, { cache: 'no-store' });
  } catch (err: any) {
    // If not found by slug, fallback to lookup by ID
    return await apiFetch<Product>(`/api/products/${encodeURIComponent(slug)}`, { cache: 'no-store' });
  }
}

export async function getProductByIdApi(id: string): Promise<Product> {
  return apiFetch<Product>(`/api/products/${encodeURIComponent(id)}`, { cache: 'no-store' });
}

export async function getCategoriesApi(): Promise<{ categories: Category[] }> {
  return apiFetch<{ categories: Category[] }>('/api/categories', { cache: 'no-store' });
}

export async function getRecentProductsApi(limit = 6): Promise<{ products: Product[] }> {
  return apiFetch<{ products: Product[] }>(`/api/products/featured/recent?limit=${limit}`, { cache: 'no-store' });
}

export async function getCategoryBySlugApi(slug: string): Promise<Category | null> {
  const { categories } = await getCategoriesApi();
  return categories.find((c) => c.slug === slug) || null;
}

// ── Orders ───────────────────────────────────────────────────────────────
export async function getCustomerOrdersApi(token: string): Promise<{ orders: Order[] }> {
  return apiFetch<{ orders: Order[] }>('/api/customer/orders', {
    method: 'GET',
    token,
  });
}

export async function getCustomerOrderByIdApi(orderId: string, token: string): Promise<Order> {
  const res = await apiFetch<{ order?: Order } | Order>(`/api/customer/orders/${encodeURIComponent(orderId)}`, {
    method: 'GET',
    token,
  });
  return (res as any).order || (res as Order);
}

export async function trackOrderApi(orderNumber: string, phone: string): Promise<{ order: Order }> {
  return apiFetch<{ order: Order }>(
    `/api/orders/track?orderNumber=${encodeURIComponent(orderNumber)}&phone=${encodeURIComponent(phone)}`
  );
}

// ── Payments & Orders ─────────────────────────────────────────────────────
export async function createOrderApi(
  data: {
    currency?: string;
    customer: {
      name: string;
      phone: string;
      whatsappNumber: string;
      email: string;
      address: string;
      city: string;
      state: string;
      pincode: string;
      trackingRequested: boolean;
      addressConfirmed: boolean;
    };
    cartItems: any[];
  },
  token?: string | null
) {
  return apiFetch<{
    orderId: string;
    orderNumber: string;
    amount: number;
    currency: string;
    payuPayload?: Record<string, string>;
    payuUrl?: string;
  }>('/api/payments/create-order', {
    method: 'POST',
    token: token || undefined,
    body: JSON.stringify(data),
  });
}

export async function verifyPaymentApi(data: {
  orderId: string;
  paymentId?: string;
  signature?: string;
}) {
  return apiFetch<{
    success: boolean;
    orderNumber: string;
    orderId: string;
    status: string;
  }>('/api/payments/verify-payment', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function checkPaymentStatusApi(orderId: string) {
  return apiFetch<{
    status: 'PAID' | 'FAILED' | 'ACTIVE' | 'PENDING' | string;
    orderNumber?: string;
    totalAmount?: number;
    reason?: string;
  }>(`/api/payments/status/${encodeURIComponent(orderId)}`);
}

// ── Support ──────────────────────────────────────────────────────────────
export async function submitSupportQueryApi(data: {
  name: string;
  mobile?: string;
  phone?: string;
  whatsapp?: string;
  whatsappNumber?: string;
  email: string;
  queryType: string;
  description: string;
}, token?: string | null) {
  const payload = {
    name: data.name,
    phone: data.phone || data.mobile,
    whatsappNumber: data.whatsappNumber || data.whatsapp || data.phone || data.mobile,
    email: data.email,
    queryType: data.queryType,
    description: data.description,
  };

  return apiFetch<{ success: boolean; message: string }>('/api/customer/support', {
    method: 'POST',
    token,
    body: JSON.stringify(payload),
  });
}

// ── Site & Delivery Settings ─────────────────────────────────────────────
export async function getSettingsApi(): Promise<{ site?: SiteSettings; upi?: any }> {
  return apiFetch<{ site?: SiteSettings; upi?: any }>('/api/public/settings');
}

export async function getDeliverySettingsApi(): Promise<DeliverySettingsData> {
  return apiFetch<DeliverySettingsData>('/api/delivery');
}

export async function calculateShippingApi(data: {
  subtotal: number;
  pincode?: string;
  city?: string;
}) {
  return apiFetch<{
    isSupported: boolean;
    shippingCharge: number;
    isFreeShipping: boolean;
    freeShippingThreshold: number;
    message?: string;
    requiresEnquiry?: boolean;
    matchedRegion?: any;
  }>('/api/delivery/calculate', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function getPostalStatesApi(): Promise<{ states: string[] }> {
  return apiFetch<{ states: string[] }>('/api/postal/states', {
    method: 'GET',
  });
}

export async function getPostalDistrictsApi(state: string): Promise<{ districts: string[] }> {
  return apiFetch<{ districts: string[] }>(`/api/postal/districts?state=${encodeURIComponent(state)}`, {
    method: 'GET',
  });
}

export async function verifyPostalPincodeApi(pincode: string): Promise<{
  isValid: boolean;
  pincode: string;
  state: string | null;
  district: string | null;
  postOffices: Array<{ name: string; branchType: string; deliveryStatus: string }>;
  isDeliverable: boolean;
  message?: string;
}> {
  return apiFetch<any>(`/api/postal/verify/${encodeURIComponent(pincode)}`, {
    method: 'GET',
  });
}

export async function submitOrderConsultantRequestApi(token: string, data: any) {
  return apiFetch<{ success: boolean; requestId: string; message: string }>('/api/customer/order-consultants', {
    method: 'POST', token, body: JSON.stringify(data),
  });
}

export async function getCustomerDeliveryEnquiriesApi(token: string) {
  return apiFetch<{ success: boolean; enquiries: any[] }>('/api/customer/order-consultants', {
    method: 'GET',
    token,
  });
}

// ── Customer Support & Queries ───────────────────────────────────────────
export async function createCustomerQueryApi(
  data: {
    category: string;
    subject: string;
    message: string;
    orderId?: string;
    priority?: string;
  },
  token: string
): Promise<{ success: boolean; query: CustomerQuery; message: string }> {
  return apiFetch<{ success: boolean; query: CustomerQuery; message: string }>(
    '/api/customer/queries',
    {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }
  );
}

export async function getCustomerQueriesApi(
  token: string
): Promise<{ queries: CustomerQuery[] }> {
  return apiFetch<{ queries: CustomerQuery[] }>('/api/customer/queries', {
    method: 'GET',
    token,
  });
}

export async function getCustomerQueryByIdApi(
  id: string,
  token: string
): Promise<{ query: CustomerQuery }> {
  return apiFetch<{ query: CustomerQuery }>(`/api/customer/queries/${encodeURIComponent(id)}`, {
    method: 'GET',
    token,
  });
}

export async function sendCustomerQueryReplyApi(
  id: string,
  message: string,
  token: string
): Promise<{ success: boolean; message: CustomerQueryMessage; queryStatus: string }> {
  return apiFetch<{ success: boolean; message: CustomerQueryMessage; queryStatus: string }>(
    `/api/customer/queries/${encodeURIComponent(id)}/messages`,
    {
      method: 'POST',
      token,
      body: JSON.stringify({ message }),
    }
  );
}
