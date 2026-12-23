project('tagfwd', 'cpp', default_options: ['cpp_std=c++20', 'warning_level=3'])

dpdk = dependency('libdpdk', version: ['>=25.11', '<26.11'], include_type: 'system')

executable('tagfwd',
  'src/main.cpp', 'src/signals.cpp', 'src/rx.cpp', 'src/worker.cpp', 'src/vlan.cpp',
  'src/reporter.cpp',
  dependencies: [dpdk, dependency('threads')])
