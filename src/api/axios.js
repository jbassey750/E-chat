
import axios from "axios";

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:5000/api"
).replace(/\/$/, "");

export const AUTH_FAILURE_EVENT = "moderator:unauthorized";

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 20000,
});

// Attach authentication to the custom API instance.
api.interceptors.request.use((config) => {
  const isLoginRequest = config.url?.includes(
    "/auth/moderator-login"
  );

  if (!isLoginRequest) {
    const token = localStorage.getItem("token");

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }

  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      window.dispatchEvent(
        new Event(AUTH_FAILURE_EVENT)
      );
    }

    return Promise.reject(error);
  }
);

export default api;
