import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { socket } from '../socket';

// Client-side validation constants (mirrors server-side security.js)
const MAX_TEAM_NAME_LENGTH = 50;
const SAFE_NAME_REGEX = /^[\p{L}\p{N}\s\-_.'!@#&]+$/u;

const Home = () => {
    const [teamName, setTeamName] = useState('');
    const [error, setError] = useState('');
    const navigate = useNavigate();

    // Listen for server-side error events (e.g., rate limiting, invalid name)
    useEffect(() => {
        const onError = ({ message }) => {
            setError(message || 'An error occurred');
        };
        socket.on('error', onError);
        return () => socket.off('error', onError);
    }, []);

    const validateTeamName = (name) => {
        const trimmed = name.trim();
        if (!trimmed) {
            return 'Team name is required';
        }
        if (trimmed.length > MAX_TEAM_NAME_LENGTH) {
            return `Team name must be ${MAX_TEAM_NAME_LENGTH} characters or less`;
        }
        if (!SAFE_NAME_REGEX.test(trimmed)) {
            return 'Team name contains invalid characters';
        }
        // Check for HTML tags (XSS attempt)
        if (/<[^>]*>/.test(trimmed)) {
            return 'Team name cannot contain HTML';
        }
        return null;
    };

    const handleTeamNameChange = (e) => {
        const value = e.target.value;
        // Enforce max length on input
        if (value.length <= MAX_TEAM_NAME_LENGTH) {
            setTeamName(value);
            setError('');
        }
    };

    const handleJoin = (e) => {
        e.preventDefault();

        const validationError = validateTeamName(teamName);
        if (validationError) {
            setError(validationError);
            return;
        }

        const cleanName = teamName.trim();
        socket.auth = { teamName: cleanName };
        socket.connect();
        socket.emit('join-team', { teamName: cleanName });
        navigate('/buzzer', { state: { teamName: cleanName } });
    };

    return (
        <div className="min-h-screen flex flex-col items-center justify-center p-4">
            <h1 className="text-4xl sm:text-6xl font-bold mb-6 sm:mb-8 text-transparent bg-clip-text bg-gradient-to-r from-cyber-neonGreen to-cyber-neonBlue animate-pulse">
                BUZZER.IO
            </h1>
            
            <form onSubmit={handleJoin} className="w-full max-w-sm bg-cyber-dark p-6 sm:p-8 rounded-xl border border-gray-800 shadow-[0_0_20px_rgba(0,255,157,0.1)]">
                <div className="mb-5 sm:mb-6">
                    <label className="block text-cyber-neonGreen font-mono mb-2 text-sm sm:text-base">TEAM NAME</label>
                    <input 
                        type="text" 
                        value={teamName}
                        onChange={handleTeamNameChange}
                        className={`w-full bg-cyber-black border p-3 rounded text-white focus:outline-none transition-all text-base ${
                            error
                                ? 'border-red-500 focus:border-red-400 focus:shadow-[0_0_10px_rgba(255,0,0,0.3)]'
                                : 'border-gray-700 focus:border-cyber-neonGreen focus:shadow-[0_0_10px_#00ff9d]'
                        }`}
                        placeholder="Enter your team name..."
                        autoFocus
                        maxLength={MAX_TEAM_NAME_LENGTH}
                    />
                    {/* Character counter */}
                    <div className="flex justify-between items-center mt-1">
                        {error ? (
                            <p className="text-red-400 font-mono text-xs animate-pulse">⚠ {error}</p>
                        ) : (
                            <span />
                        )}
                        <span className={`font-mono text-xs ${
                            teamName.length > MAX_TEAM_NAME_LENGTH * 0.8 ? 'text-yellow-400' : 'text-gray-600'
                        }`}>
                            {teamName.length}/{MAX_TEAM_NAME_LENGTH}
                        </span>
                    </div>
                </div>
                <button 
                    type="submit"
                    disabled={!teamName.trim()}
                    className={`w-full font-bold py-3 rounded transform transition-all text-lg sm:text-xl font-mono ${
                        teamName.trim()
                            ? 'bg-cyber-neonGreen text-cyber-black hover:bg-green-400 hover:scale-105 active:scale-95'
                            : 'bg-gray-700 text-gray-400 cursor-not-allowed'
                    }`}
                >
                    JOIN GAME
                </button>
            </form>
            
            <div className="mt-6 sm:mt-8 text-gray-500 font-mono text-xs sm:text-sm">
                v1.0.0 • CSE SYMPOSIUM
            </div>
        </div>
    );
};

export default Home;
