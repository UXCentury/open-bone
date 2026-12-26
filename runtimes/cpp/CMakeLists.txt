cmake_minimum_required(VERSION 3.18)
project(openbone_runtime VERSION 0.6.1 LANGUAGES C CXX)

# OpenBone C++ runtime: C++17, no engine dependencies. nlohmann/json and QuickJS (quickjs-ng v0.18.0, MIT) are
# vendored in third_party/; OPENBONE_QUICKJS_DIR can point at another quickjs-ng source tree.

option(OPENBONE_WITH_SCRIPTS "Run document scripts in embedded QuickJS" ON)
option(OPENBONE_BUILD_SHARED "Build libopenbone (shared, C API) for FFI" ON)
option(OPENBONE_BUILD_STATIC "Build the static library (needed by the tests)" ON)
option(OPENBONE_INSTALL "Generate install rules (off when embedded, e.g. by the Flutter plugin)" ON)
option(OPENBONE_BUILD_TESTS "Build the conformance runner (CTest)" ${PROJECT_IS_TOP_LEVEL})
option(OPENBONE_BUILD_EXAMPLES "Build the C example" ${PROJECT_IS_TOP_LEVEL})
set(OPENBONE_QUICKJS_DIR "" CACHE PATH "quickjs-ng source tree (empty = the vendored third_party/quickjs, or download v0.18.0)")

set(CMAKE_POSITION_INDEPENDENT_CODE ON)
include(GNUInstallDirs)

if(EMSCRIPTEN)
  # WebAssembly: no shared libraries; the module for browsers and Node is the openbone_wasm target below.
  set(OPENBONE_BUILD_SHARED OFF)
  set(CMAKE_POSITION_INDEPENDENT_CODE OFF)
  add_compile_options($<$<COMPILE_LANGUAGE:CXX>:-fwasm-exceptions>)
  # The script sandbox allows itself 512 KB of stack; Emscripten's default is 64 KB for everything.
  add_link_options(-fwasm-exceptions -sSTACK_SIZE=1MB -sALLOW_MEMORY_GROWTH=1)
endif()

if(OPENBONE_WITH_SCRIPTS)
  if(OPENBONE_QUICKJS_DIR STREQUAL "" AND EXISTS ${CMAKE_CURRENT_SOURCE_DIR}/third_party/quickjs/quickjs.c)
    set(OPENBONE_QUICKJS_DIR ${CMAKE_CURRENT_SOURCE_DIR}/third_party/quickjs)
  endif()
  if(OPENBONE_QUICKJS_DIR STREQUAL "")
    include(FetchContent)
    # Extracted files get the extraction time (CMake 3.24+ policy); spelled as a policy, not the
    # DOWNLOAD_EXTRACT_TIMESTAMP option, so the Android SDK's CMake 3.22 accepts it too.
    if(POLICY CMP0135)
      cmake_policy(SET CMP0135 NEW)
    endif()
    FetchContent_Declare(quickjs_ng
      URL https://github.com/quickjs-ng/quickjs/archive/refs/tags/v0.18.0.tar.gz
      URL_HASH SHA256=28bcd89aa3683fd2a946537e5ce3f11cc46b5cbf3383c7561aaef3df5ff9f1dd
      SOURCE_SUBDIR do-not-add)  # only download: the sources are compiled below with this project's flags
    FetchContent_MakeAvailable(quickjs_ng)
    set(OPENBONE_QUICKJS_DIR ${quickjs_ng_SOURCE_DIR})
  endif()
  add_library(openbone_quickjs STATIC
    ${OPENBONE_QUICKJS_DIR}/dtoa.c
    ${OPENBONE_QUICKJS_DIR}/libregexp.c
    ${OPENBONE_QUICKJS_DIR}/libunicode.c
    ${OPENBONE_QUICKJS_DIR}/quickjs.c)
  # SYSTEM: warnings inside quickjs.h are QuickJS's, not ours (GCC/Clang -isystem, MSVC /external:I).
  # Build tree only: an installed OpenBone doesn't expose QuickJS's headers.
  target_include_directories(openbone_quickjs SYSTEM PUBLIC $<BUILD_INTERFACE:${OPENBONE_QUICKJS_DIR}>)
  target_compile_definitions(openbone_quickjs PRIVATE _GNU_SOURCE)
  if(WIN32)
    target_compile_definitions(openbone_quickjs PRIVATE WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0601)
  endif()
  if(MSVC)
    # quickjs-ng uses C11 atomics, which MSVC only enables with these switches (as quickjs-ng's own build does).
    target_compile_options(openbone_quickjs PRIVATE /J /w /std:c11 /experimental:c11atomics)
  else()
    target_compile_options(openbone_quickjs PRIVATE -funsigned-char -w)
    find_package(Threads)
    target_link_libraries(openbone_quickjs PUBLIC ${CMAKE_THREAD_LIBS_INIT} ${CMAKE_DL_LIBS})
    find_library(M_LIBRARY m)
    if(M_LIBRARY)
      target_link_libraries(openbone_quickjs PUBLIC m)  # by name: the found path would end up in the installed package
    endif()
  endif()
endif()

set(OPENBONE_SOURCES
  src/animation.cpp
  src/c_api.cpp
  src/document.cpp
  src/geometry.cpp
  src/jsnum.cpp
  src/math.cpp
  src/particles.cpp
  src/scripting_quickjs.cpp
  src/skeleton.cpp
  src/state_machine.cpp)

function(openbone_configure target)
  target_compile_features(${target} PUBLIC cxx_std_17)
  target_include_directories(${target} PUBLIC
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    $<INSTALL_INTERFACE:${CMAKE_INSTALL_INCLUDEDIR}>)
  target_include_directories(${target} PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/third_party ${CMAKE_CURRENT_SOURCE_DIR}/src)
  # Bit-for-bit parity with the reference needs plain IEEE double arithmetic: no fused multiply-add contraction.
  if(MSVC)
    target_compile_options(${target} PRIVATE /fp:precise /bigobj)
  else()
    target_compile_options(${target} PRIVATE -ffp-contract=off -fno-fast-math)
  endif()
  if(OPENBONE_WITH_SCRIPTS)
    target_compile_definitions(${target} PRIVATE OPENBONE_WITH_SCRIPTS=1)
    target_link_libraries(${target} PRIVATE openbone_quickjs)
  else()
    target_compile_definitions(${target} PRIVATE OPENBONE_WITH_SCRIPTS=0)
  endif()
endfunction()

if(OPENBONE_BUILD_STATIC OR OPENBONE_BUILD_TESTS)
  add_library(openbone STATIC ${OPENBONE_SOURCES})
  openbone_configure(openbone)
  target_compile_definitions(openbone PUBLIC OPENBONE_STATIC)
  if(MSVC)
    # MSVC names both the static library and the DLL's import library openbone.lib; keep them apart.
    set_target_properties(openbone PROPERTIES OUTPUT_NAME openbone_static)
  endif()
  add_library(openbone::openbone ALIAS openbone)
  if(OPENBONE_INSTALL)
    install(TARGETS openbone EXPORT openboneTargets ARCHIVE DESTINATION ${CMAKE_INSTALL_LIBDIR})
  endif()
endif()

if(OPENBONE_BUILD_SHARED)
  add_library(openbone_shared SHARED ${OPENBONE_SOURCES})
  openbone_configure(openbone_shared)
  target_compile_definitions(openbone_shared PRIVATE OPENBONE_BUILDING_DLL)
  set_target_properties(openbone_shared PROPERTIES OUTPUT_NAME openbone CXX_VISIBILITY_PRESET hidden VISIBILITY_INLINES_HIDDEN ON
    VERSION ${PROJECT_VERSION} SOVERSION 0)
  add_library(openbone::shared ALIAS openbone_shared)
endif()

if(EMSCRIPTEN)
  # @openbone/wasm (packages/wasm): openbone.mjs + openbone.wasm, an ES module exporting the whole C API (_ob_*), for browsers, workers and Node.
  file(STRINGS include/openbone.h OPENBONE_API_LINES REGEX "^OB_API ")
  set(OPENBONE_EXPORTS _malloc _free)
  foreach(line IN LISTS OPENBONE_API_LINES)
    if(line MATCHES "(ob_[a-z0-9_]+)\\(")
      list(APPEND OPENBONE_EXPORTS _${CMAKE_MATCH_1})
    endif()
  endforeach()
  list(JOIN OPENBONE_EXPORTS "," OPENBONE_EXPORTS)
  add_executable(openbone_wasm wasm/module.cpp)
  target_link_libraries(openbone_wasm PRIVATE openbone)
  target_link_options(openbone_wasm PRIVATE --no-entry -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createOpenBone
    -sENVIRONMENT=web,worker,node -sFILESYSTEM=0 -sALLOW_TABLE_GROWTH=1 "-sEXPORTED_FUNCTIONS=${OPENBONE_EXPORTS}"
    "-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPU16,HEAP32,HEAPF32,HEAPF64,UTF8ToString,stringToNewUTF8,addFunction,removeFunction")
  # The build without scripts is much smaller: openbone-lite.mjs + openbone-lite.wasm.
  set_target_properties(openbone_wasm PROPERTIES SUFFIX .mjs OUTPUT_NAME openbone$<$<NOT:$<BOOL:${OPENBONE_WITH_SCRIPTS}>>:-lite>)
endif()

if(EMSCRIPTEN AND OPENBONE_BUILD_TESTS)
  add_link_options(-sNODERAWFS=1)  # tests and the benchmark read files through Node
endif()
if(OPENBONE_BUILD_TESTS)
  enable_testing()
  add_executable(openbone_conformance tests/conformance.cpp)
  target_link_libraries(openbone_conformance PRIVATE openbone)
  target_include_directories(openbone_conformance PRIVATE third_party)
  target_compile_options(openbone_conformance PRIVATE $<$<NOT:$<CXX_COMPILER_ID:MSVC>>:-ffp-contract=off>)
  get_filename_component(OPENBONE_REPO_ROOT ${CMAKE_CURRENT_SOURCE_DIR}/../.. ABSOLUTE)
  file(GLOB OPENBONE_EXPECTED ${OPENBONE_REPO_ROOT}/conformance/expected/*.json)
  foreach(f ${OPENBONE_EXPECTED})
    get_filename_component(n ${f} NAME_WE)
    add_test(NAME conformance.${n} COMMAND openbone_conformance --root ${OPENBONE_REPO_ROOT} ${f})
  endforeach()
  add_executable(openbone_unit tests/unit.cpp)
  target_link_libraries(openbone_unit PRIVATE openbone)
  target_include_directories(openbone_unit PRIVATE src third_party)
  target_compile_definitions(openbone_unit PRIVATE OPENBONE_REPO_ROOT="${OPENBONE_REPO_ROOT}")
  add_test(NAME unit COMMAND openbone_unit)
  # Document-embedded fonts: .obone/.obonb parsing, family/weight matching and the C API.
  add_executable(openbone_fonts tests/fonts.cpp)
  target_link_libraries(openbone_fonts PRIVATE openbone)
  add_test(NAME fonts COMMAND openbone_fonts)
  # The engine samples' shared sound mixer (header-only, engines/common/openbone_audio.hpp).
  add_executable(openbone_engine_audio tests/engine_audio.cpp)
  target_link_libraries(openbone_engine_audio PRIVATE openbone)
  add_test(NAME engine_audio COMMAND openbone_engine_audio ${OPENBONE_REPO_ROOT}/examples/button.obone)
  # The engine samples' shared text rasteriser (header-only, engines/common/openbone_text.hpp).
  add_executable(openbone_engine_text tests/engine_text.cpp)
  target_link_libraries(openbone_engine_text PRIVATE openbone)
  target_include_directories(openbone_engine_text SYSTEM PRIVATE third_party/stb)
  add_test(NAME engine_text COMMAND openbone_engine_text ${OPENBONE_REPO_ROOT}/examples/windswept.obone)
  # Frame-time benchmark (not a test): openbone_bench examples/knight.obone
  add_executable(openbone_bench tests/bench.cpp)
  target_link_libraries(openbone_bench PRIVATE openbone)
  set(OB_DATA ${CMAKE_CURRENT_SOURCE_DIR}/tests/data)
  add_test(NAME binary COMMAND openbone_unit ${OB_DATA}/interactive.obonb ${OB_DATA}/interactive.decoded.obone
    ${OB_DATA}/dynamics.obonb ${OB_DATA}/dynamics.decoded.obone)
  if(OPENBONE_BUILD_SHARED)
    add_executable(openbone_c_example examples/c/play.c)
    target_link_libraries(openbone_c_example PRIVATE openbone_shared)
    add_test(NAME c_example COMMAND openbone_c_example ${OPENBONE_REPO_ROOT}/conformance/fixtures/interactive.obone)
    # Bounding-box queries through the C API (ob_bounds_*), against the conformance expectations.
    add_executable(openbone_c_bounds tests/c_bounds.cpp)
    target_link_libraries(openbone_c_bounds PRIVATE openbone_shared)
    target_include_directories(openbone_c_bounds PRIVATE third_party)
    add_executable(openbone_texture_filter tests/texture_filter.cpp)
    target_link_libraries(openbone_texture_filter PRIVATE openbone_shared)
    add_test(NAME texture_filter COMMAND openbone_texture_filter)
    add_test(NAME c_bounds COMMAND openbone_c_bounds ${OPENBONE_REPO_ROOT} ${OPENBONE_REPO_ROOT}/conformance/expected/bounds.json)
    add_test(NAME c_bounds.circles COMMAND openbone_c_bounds ${OPENBONE_REPO_ROOT} ${OPENBONE_REPO_ROOT}/conformance/expected/foldersAndCircles.json)
  endif()
endif()

if(OPENBONE_INSTALL)
  if(OPENBONE_WITH_SCRIPTS)
    install(TARGETS openbone_quickjs EXPORT openboneTargets ARCHIVE DESTINATION ${CMAKE_INSTALL_LIBDIR})
  endif()
  if(OPENBONE_BUILD_SHARED)
    install(TARGETS openbone_shared EXPORT openboneTargets LIBRARY DESTINATION ${CMAKE_INSTALL_LIBDIR} RUNTIME DESTINATION ${CMAKE_INSTALL_BINDIR}
      ARCHIVE DESTINATION ${CMAKE_INSTALL_LIBDIR})
  endif()
  install(DIRECTORY include/ DESTINATION ${CMAKE_INSTALL_INCLUDEDIR})
  # find_package(openbone) → openbone::openbone (static, C++ and C API) and openbone::shared (C API).
  include(CMakePackageConfigHelpers)
  set(OPENBONE_CMAKE_DIR ${CMAKE_INSTALL_LIBDIR}/cmake/openbone)
  if(TARGET openbone_shared)
    set_target_properties(openbone_shared PROPERTIES EXPORT_NAME shared)
  endif()
  install(EXPORT openboneTargets NAMESPACE openbone:: DESTINATION ${OPENBONE_CMAKE_DIR})
  configure_package_config_file(cmake/openboneConfig.cmake.in ${CMAKE_CURRENT_BINARY_DIR}/openboneConfig.cmake
    INSTALL_DESTINATION ${OPENBONE_CMAKE_DIR})
  write_basic_package_version_file(${CMAKE_CURRENT_BINARY_DIR}/openboneConfigVersion.cmake COMPATIBILITY SameMinorVersion)
  install(FILES ${CMAKE_CURRENT_BINARY_DIR}/openboneConfig.cmake ${CMAKE_CURRENT_BINARY_DIR}/openboneConfigVersion.cmake
    DESTINATION ${OPENBONE_CMAKE_DIR})
endif()
