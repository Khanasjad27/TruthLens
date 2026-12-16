"""FastAPI routes for TruthLens Neo4j authentication, JWT sessions, Google OAuth, and profiles."""

from __future__ import annotations

import hmac
import secrets
import urllib.parse
from typing import Any
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

import auth as auth_svc

router = APIRouter(prefix="/api/auth", tags=["auth"])
admin_router = APIRouter(prefix="/api/admin", tags=["admin"])


class RegisterRequest(BaseModel):
    name: str
    email: str
    password: str
    is_journalist: bool = False
    id_card_photo: str = ""
    phone_number: str = ""
    location: str = ""
    profession: str = ""
    organization: str = ""
    preferred_language: str = "en"


class OtpSendRequest(BaseModel):
    phone_number: str


class OtpVerifyRequest(BaseModel):
    phone_number: str
    otp_code: str
    challenge_token: str


class LoginRequest(BaseModel):
    email: str
    password: str


class UpdateProfileRequest(BaseModel):
    name: str
    organization: str = ""
    location: str = ""
    preferred_language: str = "en"
    website: str = ""
    bio: str = ""


class AdminLoginRequest(BaseModel):
    username: str
    password: str


class AdminBulkActionRequest(BaseModel):
    user_ids: list[str]
    action: str
    assigned_badge: str = ""


class CreateRoleRequest(BaseModel):
    name: str
    features: list[str]


def _public_origin(request: Request) -> str:
    forwarded_host = request.headers.get("x-forwarded-host") or request.headers.get("host") or "localhost:3000"
    forwarded_proto = request.headers.get("x-forwarded-proto") or request.url.scheme or "http"
    return f"{forwarded_proto}://{forwarded_host}".rstrip("/")


def _extract_jwt(request: Request, cookie_name: str = auth_svc.SESSION_COOKIE_NAME) -> str | None:
    auth_header = (request.headers.get("authorization") or "").strip()
    if auth_header.lower().startswith("bearer "):
        tok = auth_header[7:].strip()
        if tok:
            return tok
    return request.cookies.get(cookie_name)


def _issue_jwt_cookie(response: Response, user: dict[str, Any], request: Request) -> tuple[str, int]:
    token, exp = auth_svc.create_jwt_token(user)
    is_https = (request.headers.get("x-forwarded-proto") or request.url.scheme) == "https"
    response.set_cookie(
        key=auth_svc.SESSION_COOKIE_NAME,
        value=token,
        max_age=auth_svc.jwt_ttl_seconds(),
        httponly=True,
        samesite="lax",
        secure=is_https,
        path="/",
    )
    return token, exp


def _require_authenticated_claims(request: Request, response: Response) -> dict[str, Any]:
    token = _extract_jwt(request)
    claims, expired = auth_svc.decode_jwt_token(token)
    if not claims:
        if token:
            response.delete_cookie(key=auth_svc.SESSION_COOKIE_NAME, path="/")
        msg = "Your session has expired. Please sign in again." if expired else "Please sign in to continue."
        raise HTTPException(status_code=401, detail=msg)
    return claims


@router.get("/config")
def get_auth_config(request: Request):
    cfg = auth_svc.google_oauth_config(_public_origin(request))
    return {
        "google_enabled": bool(cfg["enabled"]),
        "storage": "neo4j",
        "encryption": "argon2id",
        "jwt_ttl_seconds": auth_svc.jwt_ttl_seconds(),
    }


@router.get("/me")
def get_current_user(request: Request, response: Response):
    token = _extract_jwt(request)
    claims, expired = auth_svc.decode_jwt_token(token)
    if not claims:
        if token:
            response.delete_cookie(key=auth_svc.SESSION_COOKIE_NAME, path="/")
        return {"user": None, "expired": bool(expired), "expires_at": None}

    user = auth_svc.get_user_by_id(str(claims["sub"]))
    if not user:
        response.delete_cookie(key=auth_svc.SESSION_COOKIE_NAME, path="/")
        return {"user": None, "expired": False, "expires_at": None}
    return {"user": user, "expired": False, "expires_at": int(claims["exp"])}


@router.get("/profile")
def get_profile(request: Request, response: Response):
    claims = _require_authenticated_claims(request, response)
    user = auth_svc.get_user_by_id(str(claims["sub"]))
    if not user:
        response.delete_cookie(key=auth_svc.SESSION_COOKIE_NAME, path="/")
        raise HTTPException(status_code=401, detail="Account session no longer valid.")
    return {"user": user, "expires_at": int(claims["exp"])}


@router.put("/profile")
def update_profile(payload: UpdateProfileRequest, request: Request, response: Response):
    claims = _require_authenticated_claims(request, response)
    try:
        user = auth_svc.update_user_profile(str(claims["sub"]), payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"user": user, "expires_at": int(claims["exp"])}


@router.post("/otp/send")
def send_demo_otp(payload: OtpSendRequest):
    try:
        challenge = auth_svc.create_phone_otp(payload.phone_number)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "ok": True,
        "demo_mode": True,
        "phone_number": challenge["phone_number"],
        "challenge_token": challenge["challenge_token"],
        "demo_otp": challenge["demo_otp"],
        "expires_in_seconds": challenge["expires_in_seconds"],
    }


@router.post("/otp/verify")
def verify_demo_otp(payload: OtpVerifyRequest):
    try:
        proof_token = auth_svc.verify_phone_otp(
            phone=payload.phone_number,
            code=payload.otp_code,
            challenge_token=payload.challenge_token,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "verified": True,
        "phone_number": auth_svc.normalize_phone(payload.phone_number),
        "otp_proof_token": proof_token,
    }


@router.post("/register")
def register(payload: RegisterRequest, request: Request, response: Response):
    try:
        user = auth_svc.register_local_user(
            name=payload.name,
            email=payload.email,
            password=payload.password,
            is_journalist=payload.is_journalist,
            id_card_photo=payload.id_card_photo,
            phone_number=payload.phone_number,
            location=payload.location,
            profession=payload.profession,
            organization=payload.organization,
            preferred_language=payload.preferred_language,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    token, exp = _issue_jwt_cookie(response, user, request)
    return {"user": user, "token": token, "expires_at": exp}


@router.post("/login")
def login(payload: LoginRequest, request: Request, response: Response):
    try:
        user = auth_svc.authenticate_local_user(payload.email, payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    token, exp = _issue_jwt_cookie(response, user, request)
    return {"user": user, "token": token, "expires_at": exp}


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(key=auth_svc.SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/google/start")
def google_oauth_start(request: Request):
    origin = _public_origin(request)
    cfg = auth_svc.google_oauth_config(origin)
    if not cfg["enabled"]:
        msg = urllib.parse.quote(
            "Google Sign-In needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET set in .env first. You can sign in or register with email below."
        )
        return RedirectResponse(url=f"/?auth_error={msg}", status_code=302)

    state = secrets.token_urlsafe(24)
    authorize_url = auth_svc.build_google_authorize_url(
        client_id=cfg["client_id"],
        redirect_uri=cfg["redirect_uri"],
        state=state,
    )
    resp = RedirectResponse(url=authorize_url, status_code=302)
    is_https = (request.headers.get("x-forwarded-proto") or request.url.scheme) == "https"
    resp.set_cookie(
        key=auth_svc.OAUTH_STATE_COOKIE_NAME,
        value=state,
        max_age=600,
        httponly=True,
        samesite="lax",
        secure=is_https,
        path="/",
    )
    return resp


@router.get("/google/callback")
def google_oauth_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
):
    origin = _public_origin(request)
    if error:
        msg = urllib.parse.quote(f"Google Sign-In was cancelled or declined ({error}).")
        return RedirectResponse(url=f"/?auth_error={msg}", status_code=302)

    expected_state = request.cookies.get(auth_svc.OAUTH_STATE_COOKIE_NAME) or ""
    if not code or not state or not expected_state or not hmac.compare_digest(state, expected_state):
        msg = urllib.parse.quote("Google Sign-In session expired. Please try again.")
        return RedirectResponse(url=f"/?auth_error={msg}", status_code=302)

    cfg = auth_svc.google_oauth_config(origin)
    if not cfg["enabled"]:
        msg = urllib.parse.quote("Google Sign-In is not configured on this server.")
        return RedirectResponse(url=f"/?auth_error={msg}", status_code=302)

    try:
        profile = auth_svc.exchange_google_code(
            code=code,
            client_id=cfg["client_id"],
            client_secret=cfg["client_secret"],
            redirect_uri=cfg["redirect_uri"],
        )
        user = auth_svc.upsert_google_user(
            email=str(profile.get("email", "")),
            name=str(profile.get("name") or profile.get("given_name") or ""),
            google_sub=str(profile.get("sub") or ""),
            avatar_url=str(profile.get("picture") or ""),
        )
    except Exception as exc:
        msg = urllib.parse.quote(f"Could not finish Google Sign-In: {exc}")
        return RedirectResponse(url=f"/?auth_error={msg}", status_code=302)

    resp = RedirectResponse(url="/?auth_status=success", status_code=302)
    resp.delete_cookie(key=auth_svc.OAUTH_STATE_COOKIE_NAME, path="/")
    _issue_jwt_cookie(resp, user, request)
    return resp


def _require_admin_claims(request: Request, response: Response) -> dict[str, Any]:
    token = _extract_jwt(request, auth_svc.ADMIN_COOKIE_NAME)
    claims, expired = auth_svc.decode_admin_jwt(token)
    if not claims:
        if token:
            response.delete_cookie(key=auth_svc.ADMIN_COOKIE_NAME, path="/")
        msg = "Admin session expired. Please log in again." if expired else "Administrator authentication required."
        raise HTTPException(status_code=401, detail=msg)
    return claims


@admin_router.get("/me")
def get_admin_session(request: Request, response: Response):
    token = _extract_jwt(request, auth_svc.ADMIN_COOKIE_NAME)
    claims, expired = auth_svc.decode_admin_jwt(token)
    if not claims:
        if token:
            response.delete_cookie(key=auth_svc.ADMIN_COOKIE_NAME, path="/")
        return {"admin": None, "expired": bool(expired), "expires_at": None}
    return {
        "admin": {"username": str(claims.get("name") or "admin"), "role": "superadmin"},
        "expired": False,
        "expires_at": int(claims["exp"]),
    }


@admin_router.post("/login")
def admin_login(payload: AdminLoginRequest, request: Request, response: Response):
    try:
        admin = auth_svc.authenticate_admin(payload.username, payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    token, exp = auth_svc.create_admin_jwt(admin["username"])
    is_https = (request.headers.get("x-forwarded-proto") or request.url.scheme) == "https"
    response.set_cookie(
        key=auth_svc.ADMIN_COOKIE_NAME,
        value=token,
        max_age=auth_svc.jwt_ttl_seconds(),
        httponly=True,
        samesite="lax",
        secure=is_https,
        path="/",
    )
    return {"admin": admin, "token": token, "expires_at": exp}


@admin_router.post("/logout")
def admin_logout(response: Response):
    response.delete_cookie(key=auth_svc.ADMIN_COOKIE_NAME, path="/")
    return {"ok": True}


@admin_router.get("/users")
def admin_users_list(request: Request, response: Response):
    _require_admin_claims(request, response)
    users = auth_svc.admin_list_users()
    return {
        "users": users,
        "actions": auth_svc.admin_available_actions(),
        "roles": auth_svc.admin_list_roles(),
        "available_features": auth_svc.WEBSITE_FEATURES,
    }


@admin_router.post("/users/action")
def admin_users_action(payload: AdminBulkActionRequest, request: Request, response: Response):
    _require_admin_claims(request, response)
    try:
        result = auth_svc.admin_execute_user_action(
            payload.user_ids,
            payload.action,
            assigned_badge=payload.assigned_badge,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return result


@admin_router.get("/roles")
def admin_roles_list(request: Request, response: Response):
    _require_admin_claims(request, response)
    return {
        "roles": auth_svc.admin_list_roles(),
        "available_features": auth_svc.WEBSITE_FEATURES,
    }


@admin_router.post("/roles")
def admin_roles_create(payload: CreateRoleRequest, request: Request, response: Response):
    _require_admin_claims(request, response)
    try:
        role = auth_svc.admin_create_role(payload.name, payload.features)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "role": role,
        "roles": auth_svc.admin_list_roles(),
        "actions": auth_svc.admin_available_actions(),
    }


@admin_router.put("/roles/{role_id}")
def admin_roles_update(role_id: str, payload: CreateRoleRequest, request: Request, response: Response):
    _require_admin_claims(request, response)
    try:
        role = auth_svc.admin_update_role(role_id, payload.name, payload.features)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "role": role,
        "roles": auth_svc.admin_list_roles(),
        "actions": auth_svc.admin_available_actions(),
    }


@admin_router.delete("/roles/{role_id}")
def admin_roles_delete(role_id: str, request: Request, response: Response):
    _require_admin_claims(request, response)
    try:
        auth_svc.admin_delete_role(role_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "ok": True,
        "roles": auth_svc.admin_list_roles(),
        "actions": auth_svc.admin_available_actions(),
    }
