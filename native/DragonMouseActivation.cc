#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <commctrl.h>
#include <node_api.h>

#include <cstring>

namespace {

constexpr UINT_PTR kCharacterSubclass = 1;

// 角色客户区在后台也要处理鼠标按下，同时保留原前台窗口的键盘焦点。
LRESULT CALLBACK CharacterWindowProc(HWND window, UINT message, WPARAM wparam,
                                     LPARAM lparam, UINT_PTR id, DWORD_PTR) {
  if (message == WM_MOUSEACTIVATE && LOWORD(lparam) == HTCLIENT)
    return MA_NOACTIVATE;

  if (message == WM_NCDESTROY)
    RemoveWindowSubclass(window, CharacterWindowProc, id);

  return DefSubclassProc(window, message, wparam, lparam);
}

// 只允许 Electron 主线程给自己的角色窗口安装回调，随窗口销毁卸载。
napi_value KeepMouseActivationInactive(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argument = nullptr;
  void* bytes = nullptr;
  size_t length = 0;
  if (napi_get_cb_info(env, info, &argc, &argument, nullptr, nullptr) != napi_ok ||
      argc != 1 ||
      napi_get_buffer_info(env, argument, &bytes, &length) != napi_ok ||
      length != sizeof(HWND)) {
    napi_throw_type_error(env, nullptr, "Expected a Windows window handle buffer");
    return nullptr;
  }

  HWND window;
  std::memcpy(&window, bytes, sizeof(window));
  DWORD owner = 0;
  if (GetWindowThreadProcessId(window, &owner) != GetCurrentThreadId() ||
      owner != GetCurrentProcessId() ||
      !SetWindowSubclass(window, CharacterWindowProc, kCharacterSubclass, 0)) {
    napi_throw_error(env, nullptr, "Unable to register character mouse activation handler");
    return nullptr;
  }

  napi_value result;
  return napi_get_undefined(env, &result) == napi_ok ? result : nullptr;
}

}  // namespace

// 入口只暴露角色窗口的安装操作，回调留在 Win32 窗口线程处理。
NAPI_MODULE_INIT() {
  napi_value install;
  if (napi_create_function(env, "keepMouseActivationInactive", NAPI_AUTO_LENGTH,
                           KeepMouseActivationInactive, nullptr, &install) != napi_ok ||
      napi_set_named_property(env, exports, "keepMouseActivationInactive", install) != napi_ok) {
    napi_throw_error(env, nullptr, "Unable to initialize character mouse activation module");
    return nullptr;
  }
  return exports;
}
