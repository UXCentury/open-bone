# Uses an installed OpenBone Lib the way a game would: find_package, then link the static and the shared library.
cmake_minimum_required(VERSION 3.18)
project(openbone_package_test LANGUAGES C CXX)
find_package(openbone REQUIRED)
enable_testing()
get_filename_component(CPP ${CMAKE_CURRENT_SOURCE_DIR}/../.. ABSOLUTE)

add_executable(use_static ${CPP}/tests/bench.cpp)
target_link_libraries(use_static PRIVATE openbone::openbone)
add_test(NAME static COMMAND use_static --seconds 0.1 --counts 1 ${CPP}/../../examples/knight.obone)

add_executable(use_shared ${CPP}/examples/c/play.c)
target_link_libraries(use_shared PRIVATE openbone::shared)
add_test(NAME shared COMMAND use_shared ${CPP}/../../conformance/fixtures/interactive.obone)
if(WIN32)
  add_custom_command(TARGET use_shared POST_BUILD COMMAND ${CMAKE_COMMAND} -E copy_if_different
    $<TARGET_FILE:openbone::shared> $<TARGET_FILE_DIR:use_shared>)
endif()
