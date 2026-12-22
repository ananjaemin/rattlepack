#include <fstream>
#include <iostream>
#include <iterator>
#include <hermes/hermes.h>
#include <jsi/jsi.h>
namespace jsi = facebook::jsi;
// The same Hermes that React Native ships, without an app around it. Runs source
// or bytecode files in turn in one runtime. print() writes a line.
int main(int argc, char **argv) {
  auto runtime = facebook::hermes::makeHermesRuntime(::hermes::vm::RuntimeConfig::Builder()
    .withMicrotaskQueue(true).build());
  auto &rt = *runtime;
  rt.global().setProperty(rt, "print", jsi::Function::createFromHostFunction(rt,
    jsi::PropNameID::forAscii(rt, "print"), 1,
    [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t n) {
      for (size_t i = 0; i < n; i++) std::cout << (i ? " " : "") << args[i].toString(rt).utf8(rt);
      std::cout << "\n";
      return jsi::Value::undefined();
    }));
  try {
    for (int i = 1; i < argc; i++) {
      std::ifstream in(argv[i], std::ios::binary);
      if (!in) { std::cerr << "Cannot read " << argv[i] << "\n"; return 2; }
      std::string data((std::istreambuf_iterator<char>(in)), {});
      rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(std::move(data)), argv[i]);
      while (!rt.drainMicrotasks()) {}
    }
  } catch (const jsi::JSError &e) {
    std::cout.flush();
    std::cerr << e.getMessage() << "\n" << e.getStack() << "\n";
    return 1;
  } catch (const std::exception &e) {
    std::cerr << e.what() << "\n";
    return 1;
  }
}
