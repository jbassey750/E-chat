import AppRouter from "./routes/AppRouter";
import { ModeratorProvider } from "./context/ModeratorContext";

function App() {
  return (
    <ModeratorProvider>
      <AppRouter />
    </ModeratorProvider>
  );
}

export default App;