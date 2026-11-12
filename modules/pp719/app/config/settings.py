import os
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent
DEV = os.environ.get("GRAPHFLOW_DEV") == "1"
SECRET_KEY = os.environ.get("GRAPHFLOW_SECRET_KEY", "")
if not SECRET_KEY:
    raise ImproperlyConfigured("Set GRAPHFLOW_SECRET_KEY.")
if not DEV and (len(SECRET_KEY) < 50 or SECRET_KEY.startswith("replace-")):
    raise ImproperlyConfigured("Production requires a unique secret of at least 50 characters.")
DEBUG = DEV
ALLOWED_HOSTS = os.environ.get("GRAPHFLOW_HOSTS", "127.0.0.1,localhost,testserver").split(",")
INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "workspace",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "workspace.ssp_bridge.SspBridgeMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
if os.environ.get("GRAPHFLOW_SQLITE") == "1":
    if not DEV:
        raise ImproperlyConfigured("SQLite is for explicit local development only.")
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": os.environ.get("GRAPHFLOW_SQLITE_PATH", BASE_DIR / "local.sqlite3"),
            # Serialize local writers before their first read, avoiding SQLite's
            # deferred read-to-write upgrade failures under parallel API requests.
            "OPTIONS": {"timeout": 30, "transaction_mode": "IMMEDIATE"},
        }
    }
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": os.environ.get("POSTGRES_DB", "graphflow719"),
            "USER": os.environ.get("POSTGRES_USER", "graphflow"),
            "PASSWORD": os.environ.get("POSTGRES_PASSWORD", ""),
            "HOST": os.environ.get("POSTGRES_HOST", "127.0.0.1"),
            "PORT": os.environ.get("POSTGRES_PORT", "5432"),
        }
    }
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
USE_TZ = True
TIME_ZONE = "Europe/Moscow"
LANGUAGE_CODE = "ru"
MEDIA_ROOT = Path(os.environ.get("GRAPHFLOW_FILES", BASE_DIR / "private-files"))
FILE_UPLOAD_MAX_MEMORY_SIZE = 1024 * 1024
DATA_UPLOAD_MAX_MEMORY_SIZE = 12 * 1024 * 1024
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = not DEV
CSRF_COOKIE_SECURE = not DEV
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_SSL_REDIRECT = not DEV
if os.environ.get("GRAPHFLOW_TRUST_PROXY") == "1":
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_HSTS_SECONDS = int(os.environ.get("GRAPHFLOW_HSTS_SECONDS", "0"))
CSRF_TRUSTED_ORIGINS = [x for x in os.environ.get("GRAPHFLOW_CSRF_ORIGINS", "").split(",") if x]
AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 12},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
]

if DEV:
    CSRF_TRUSTED_ORIGINS += ["http://127.0.0.1:5174", "http://localhost:5174"]

CSRF_FAILURE_VIEW = "workspace.views.csrf_failure"

SESSION_COOKIE_NAME = os.environ.get("GRAPHFLOW_SESSION_COOKIE", "graphflow719_session")

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ]
        },
    }
]
STATIC_URL = "/control-static/"
STATIC_ROOT = BASE_DIR / "static-collected"

# Mounted behind the unified Graphflow gateway.
FORCE_SCRIPT_NAME = "/719"
STATIC_URL = "/719/control-static/"
CSRF_COOKIE_PATH = "/719/"
SESSION_COOKIE_PATH = "/719/"
GRAPHFLOW_EDITOR_INDEX = os.environ.get("GRAPHFLOW_EDITOR_INDEX") or str(
    BASE_DIR.parents[2] / "frontend/dist/index.html"
)

GRAPHFLOW_UNIFIED = os.environ.get("GRAPHFLOW_UNIFIED") == "1"
SSP_719_BRIDGE_SECRET = os.environ.get("SSP_719_BRIDGE_SECRET", "")
if GRAPHFLOW_UNIFIED and len(SSP_719_BRIDGE_SECRET) < 32:
    raise ImproperlyConfigured("Unified Graphflow requires SSP_719_BRIDGE_SECRET (32+ characters).")
