cmake_minimum_required(VERSION 3.18)
project(openbone_sdl3 LANGUAGES C CXX)

# SDL3 sample renderer. Uses an installed SDL3 (find_package) or builds SDL 3.4 from source
# (-DOPENBONE_FETCH_SDL3=ON, the default when none is found). stb_image and stb_truetype (third_party/stb) decode PNG/JPEG textures and draw text.

option(OPENBONE_FETCH_SDL3 "Download and build SDL3 when it is not installed" ON)
include(FetchContent)

find_package(SDL3 3.2 CONFIG QUIET)
if(NOT SDL3_FOUND AND OPENBONE_FETCH_SDL3)
  set(SDL_SHARED OFF CACHE BOOL "" FORCE)
  set(SDL_STATIC ON CACHE BOOL "" FORCE)
  set(SDL_TEST_LIBRARY OFF CACHE BOOL "" FORCE)
  set(SDL_TESTS OFF CACHE BOOL "" FORCE)
  set(SDL_EXAMPLES OFF CACHE BOOL "" FORCE)
  set(SDL_INSTALL OFF CACHE BOOL "" FORCE)
  FetchContent_Declare(sdl3 URL https://github.com/libsdl-org/SDL/releases/download/release-3.4.22/SDL3-3.4.22.tar.gz DOWNLOAD_EXTRACT_TIMESTAMP TRUE)
  FetchContent_MakeAvailable(sdl3)
endif()

set(OPENBONE_BUILD_SHARED OFF CACHE BOOL "" FORCE)
set(OPENBONE_BUILD_TESTS OFF CACHE BOOL "" FORCE)
add_subdirectory(${CMAKE_CURRENT_SOURCE_DIR}/../.. openbone EXCLUDE_FROM_ALL)

add_executable(openbone_sdl3 main.cpp)
target_include_directories(openbone_sdl3 PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/../common ${CMAKE_CURRENT_SOURCE_DIR}/../../third_party/stb)
target_link_libraries(openbone_sdl3 PRIVATE SDL3::SDL3 openbone::openbone)  # SDL3::SDL3: the shared or the static library
target_compile_features(openbone_sdl3 PRIVATE cxx_std_17)
